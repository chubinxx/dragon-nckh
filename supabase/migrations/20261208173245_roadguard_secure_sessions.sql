-- Apply after the tracking/GPS migrations, together with the new frontend.
BEGIN;
CREATE SCHEMA IF NOT EXISTS roadguard_private;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
REVOKE ALL ON SCHEMA roadguard_private FROM PUBLIC;
GRANT USAGE ON SCHEMA roadguard_private TO anon, authenticated;
ALTER TABLE public.custom_users ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
ALTER TABLE public.detections
  ADD COLUMN IF NOT EXISTS notes text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'unreviewed';

CREATE TABLE IF NOT EXISTS roadguard_private.passwords (
  user_id uuid PRIMARY KEY REFERENCES public.custom_users(id) ON DELETE CASCADE,
  hash text NOT NULL
);
CREATE TABLE IF NOT EXISTS roadguard_private.sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.custom_users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days'
);
CREATE INDEX IF NOT EXISTS roadguard_sessions_user ON roadguard_private.sessions(user_id);
CREATE TABLE IF NOT EXISTS roadguard_private.login_attempts (
  username text PRIMARY KEY, started_at timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0
);
ALTER TABLE roadguard_private.passwords ENABLE ROW LEVEL SECURITY;
ALTER TABLE roadguard_private.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE roadguard_private.login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA roadguard_private FROM PUBLIC, anon, authenticated;

-- Pre-hashing avoids bcrypt's 72-byte input truncation, including Unicode passwords.
INSERT INTO roadguard_private.passwords(user_id, hash)
SELECT id, extensions.crypt(encode(extensions.digest(password, 'sha256'), 'hex'), extensions.gen_salt('bf', 10))
FROM public.custom_users ON CONFLICT (user_id) DO NOTHING;
UPDATE public.custom_users SET password = '' WHERE password <> '';

CREATE OR REPLACE FUNCTION roadguard_private.actor_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.user_id FROM roadguard_private.sessions s
  JOIN public.custom_users u ON u.id = s.user_id
  WHERE s.token_hash = encode(extensions.digest(
    coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'x-roadguard-session', ''), 'sha256'), 'hex')
    AND s.expires_at > now() AND u.is_active
$$;
CREATE OR REPLACE FUNCTION roadguard_private.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce((SELECT role = 'admin' FROM public.custom_users WHERE id = roadguard_private.actor_id()), false)
$$;

CREATE OR REPLACE FUNCTION roadguard_private.authenticate(p_username text, p_password text, p_signup boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE u public.custom_users; secret text; password_hash text; tries integer;
BEGIN
  p_username := btrim(p_username);
  IF p_username IS NULL OR length(p_username) NOT BETWEEN 1 AND 80 OR p_password IS NULL
     OR octet_length(p_password) NOT BETWEEN 1 AND 1024 THEN
    RETURN jsonb_build_object('error', 'Tên đăng nhập hoặc mật khẩu không hợp lệ.');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_username, 0));
  DELETE FROM roadguard_private.login_attempts WHERE started_at < now() - interval '15 minutes';
  INSERT INTO roadguard_private.login_attempts(username, attempts) VALUES (p_username, 1)
  ON CONFLICT (username) DO UPDATE SET attempts = roadguard_private.login_attempts.attempts + 1
  RETURNING attempts INTO tries;
  IF tries > 15 THEN RETURN jsonb_build_object('error', 'Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau 15 phút.'); END IF;
  IF p_signup THEN
    IF length(p_password) < 8 THEN RETURN jsonb_build_object('error', 'Mật khẩu cần ít nhất 8 ký tự.'); END IF;
    IF EXISTS (SELECT 1 FROM public.custom_users WHERE username = p_username) THEN
      RETURN jsonb_build_object('error', 'Tên đăng nhập đã tồn tại.');
    END IF;
    INSERT INTO public.custom_users(username, password, role) VALUES (p_username, '', 'member') RETURNING * INTO u;
    INSERT INTO roadguard_private.passwords(user_id, hash) VALUES (u.id,
      extensions.crypt(encode(extensions.digest(p_password, 'sha256'), 'hex'), extensions.gen_salt('bf', 10)));
  ELSE
    SELECT * INTO u FROM public.custom_users WHERE username = p_username AND is_active;
    SELECT hash INTO password_hash FROM roadguard_private.passwords WHERE user_id = u.id;
    IF password_hash IS NULL OR extensions.crypt(encode(extensions.digest(p_password, 'sha256'), 'hex'), password_hash) <> password_hash THEN
      RETURN jsonb_build_object('error', 'Sai tên đăng nhập hoặc mật khẩu.');
    END IF;
  END IF;
  DELETE FROM roadguard_private.login_attempts WHERE username = p_username;
  DELETE FROM roadguard_private.sessions WHERE expires_at < now();
  secret := encode(extensions.gen_random_bytes(32), 'hex');
  INSERT INTO roadguard_private.sessions(token_hash, user_id)
    VALUES (encode(extensions.digest(secret, 'sha256'), 'hex'), u.id);
  RETURN jsonb_build_object('token', secret, 'profile', jsonb_build_object('id', u.id, 'username', u.username, 'role', u.role, 'is_active', u.is_active));
END $$;

CREATE OR REPLACE FUNCTION public.roadguard_login(p_username text, p_password text, p_signup boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT roadguard_private.authenticate(p_username, p_password, p_signup)
$$;
CREATE OR REPLACE FUNCTION public.roadguard_profile() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object('id', id, 'username', username, 'role', role, 'is_active', is_active)
  FROM public.custom_users WHERE id = roadguard_private.actor_id()
$$;
CREATE OR REPLACE FUNCTION roadguard_private.logout() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM roadguard_private.sessions WHERE token_hash = encode(extensions.digest(
    coalesce(nullif(current_setting('request.headers', true), '')::jsonb->>'x-roadguard-session', ''), 'sha256'), 'hex')
$$;
CREATE OR REPLACE FUNCTION public.roadguard_logout() RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT roadguard_private.logout() $$;

CREATE OR REPLACE FUNCTION roadguard_private.change_password(p_password text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := roadguard_private.actor_id();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Cần đăng nhập.' USING ERRCODE = '42501'; END IF;
  IF p_password IS NULL OR length(p_password) < 8 OR octet_length(p_password) > 1024 THEN
    RAISE EXCEPTION 'Mật khẩu cần ít nhất 8 ký tự và tối đa 1024 byte.';
  END IF;
  UPDATE roadguard_private.passwords SET hash = extensions.crypt(
    encode(extensions.digest(p_password, 'sha256'), 'hex'), extensions.gen_salt('bf', 10)) WHERE user_id = actor;
  DELETE FROM roadguard_private.sessions WHERE user_id = actor;
END $$;
CREATE OR REPLACE FUNCTION public.roadguard_change_password(p_password text) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$ SELECT roadguard_private.change_password(p_password) $$;

-- Role/activation changes revoke existing sessions. The last active admin is retained.
CREATE OR REPLACE FUNCTION roadguard_private.guard_user_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.role NOT IN ('admin', 'member') OR length(btrim(NEW.username)) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Thông tin người dùng không hợp lệ.';
  END IF;
  IF OLD.role = 'admin' AND OLD.is_active AND (NEW.role <> 'admin' OR NOT NEW.is_active) THEN
    PERFORM pg_advisory_xact_lock(817462941);
    IF NOT EXISTS (SELECT 1 FROM public.custom_users WHERE role = 'admin' AND is_active AND id <> OLD.id) THEN
      RAISE EXCEPTION 'Cần giữ ít nhất một quản trị viên đang hoạt động.';
    END IF;
  END IF;
  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    DELETE FROM roadguard_private.sessions WHERE user_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS roadguard_user_update ON public.custom_users;
CREATE TRIGGER roadguard_user_update BEFORE UPDATE ON public.custom_users
FOR EACH ROW EXECUTE FUNCTION roadguard_private.guard_user_update();

ALTER TABLE public.custom_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detections ENABLE ROW LEVEL SECURITY;
-- Replace permissive legacy policies on these two application tables.
DO $$ DECLARE p record; BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('custom_users', 'detections') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;
REVOKE ALL ON public.custom_users FROM anon, authenticated;
GRANT SELECT (id, username, role, created_at, is_active), UPDATE (username, role, is_active) ON public.custom_users TO anon, authenticated;
REVOKE ALL ON public.detections FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.detections TO anon, authenticated;
CREATE POLICY users_read ON public.custom_users FOR SELECT TO anon, authenticated
USING (id = (SELECT roadguard_private.actor_id()) OR (SELECT roadguard_private.is_admin()));
CREATE POLICY users_admin_update ON public.custom_users FOR UPDATE TO anon, authenticated
USING ((SELECT roadguard_private.is_admin())) WITH CHECK ((SELECT roadguard_private.is_admin()));
CREATE POLICY detections_read ON public.detections FOR SELECT TO anon, authenticated
USING (user_id = (SELECT roadguard_private.actor_id()) OR (SELECT roadguard_private.is_admin()));
CREATE POLICY detections_insert ON public.detections FOR INSERT TO anon, authenticated
WITH CHECK (user_id = (SELECT roadguard_private.actor_id()));
CREATE POLICY detections_admin_update ON public.detections FOR UPDATE TO anon, authenticated
USING ((SELECT roadguard_private.is_admin())) WITH CHECK ((SELECT roadguard_private.is_admin()));
CREATE POLICY detections_admin_delete ON public.detections FOR DELETE TO anon, authenticated
USING ((SELECT roadguard_private.is_admin()));

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA roadguard_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION roadguard_private.actor_id(), roadguard_private.is_admin(),
  roadguard_private.authenticate(text,text,boolean), roadguard_private.logout(), roadguard_private.change_password(text)
TO anon, authenticated;
REVOKE ALL ON FUNCTION public.roadguard_login(text,text,boolean), public.roadguard_profile(),
  public.roadguard_logout(), public.roadguard_change_password(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.roadguard_login(text,text,boolean), public.roadguard_profile(),
  public.roadguard_logout(), public.roadguard_change_password(text) TO anon, authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
