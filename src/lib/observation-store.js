let database;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('roadguard-observations', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pending', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function transaction(mode, action) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('pending', mode);
    const request = action(tx.objectStore('pending'));
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Không ghi được hàng đợi trên thiết bị.'));
  });
}

export const pendingObservations = {
  put: observation => transaction('readwrite', store => store.put(observation)),
  all: () => transaction('readonly', store => store.getAll()),
  remove: id => transaction('readwrite', store => store.delete(id)),
};

export async function uploadObservation(client, item, mode = 'database') {
  if (mode === 'database') {
    if (item.blob.size > 1_000_000) throw new Error('Ảnh vượt 1 MB, chưa đồng bộ.');
    const bytes = new Uint8Array(await item.blob.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 4096) binary += String.fromCharCode(...bytes.subarray(offset, offset + 4096));
    const { error } = await client.from('detections').upsert({ ...item.row,
      image_url: `data:image/jpeg;base64,${btoa(binary)}` }, { onConflict: 'id', ignoreDuplicates: true });
    if (error) throw error;
    return;
  }
  const path = `detections/${item.row.user_id}/${item.id}.jpg`;
  const { error: uploadError } = await client.storage.from('pothole-images')
    .upload(path, item.blob, { contentType: 'image/jpeg', upsert: false });
  // Immutable UUID paths let a retry reuse a committed upload after a lost ACK.
  // This needs INSERT/SELECT storage policies, not an extra UPDATE permission.
  if (uploadError && String(uploadError.statusCode) !== '409') throw uploadError;
  const { data } = client.storage.from('pothole-images').getPublicUrl(path);
  // Same primary key on every retry, including a lost acknowledgement after commit.
  const { error } = await client.from('detections')
    .upsert({ ...item.row, image_url: data.publicUrl }, { onConflict: 'id' });
  if (error) throw error;
}
