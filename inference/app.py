"""Gradio UI + /detect_frame API for the road scanning frontend."""
import os
import time
import uuid

import gradio as gr
from huggingface_hub import hf_hub_download
import spaces
from spaces.config import Config

from service import Detector

model_path = os.environ.get("MODEL_PATH", "best.pt")
if os.environ.get("MODEL_REPO_ID"):
    model_path = hf_hub_download(os.environ["MODEL_REPO_ID"],
                                  filename=os.environ.get("MODEL_FILENAME", "best.pt"),
                                  revision=os.environ.get("MODEL_REVISION", "main"))
detector = Detector(model_path)
if Config.zero_gpu and detector.staging is not None:
    raise RuntimeError("ZeroGPU needs the NEW best.pt checkpoint. The OpenVINO export must run on CPU.")


@spaces.GPU
def gpu_inference(image, confidence):
    # The decorator is effect-free outside ZeroGPU; OpenVINO runs locally on CPU.
    return detector.infer(image, confidence)


def detect_frame(image, session_id, captured_at, confidence):
    if image is None:
        raise gr.Error("Chọn ảnh hoặc gửi khung hình từ camera.")
    try:
        uuid.UUID(session_id)
        confidence = float(confidence)
        if captured_at == 0:
            captured_at = int(time.time() * 1000)
        if not 0 < confidence <= 1:
            raise ValueError("Confidence must be between 0 and 1")
        result = gpu_inference(image, confidence)
        return detector.format_result(result, session_id, captured_at, confidence)
    except ValueError as error:
        raise gr.Error(str(error)) from error


demo = gr.Interface(
    fn=detect_frame,
    inputs=[gr.Image(type="pil", label="Ảnh mặt đường"),
            gr.Textbox(label="Mã phiên camera (UUID)", value=lambda: str(uuid.uuid4())),
            gr.Number(label="Thời điểm chụp (Unix milliseconds)", value=0),
            gr.Slider(0.1, 0.9, value=0.25, step=0.05, label="Ngưỡng tin cậy")],
    outputs=gr.JSON(label="Nhận diện và tracking"),
    api_name="detect_frame", title="RoadGuard — Camera tracking API",
    description="ByteTrack riêng cho từng phiên. Gửi ảnh liên tiếp; khoảng ngắt trên 2 giây sẽ bắt đầu lượt tracking mới. GPS do web ghép tại lúc chụp.",
)
demo.queue(default_concurrency_limit=1, max_size=16)

if __name__ == "__main__":
    demo.launch(server_name=os.environ.get("SERVER_NAME", "127.0.0.1") if not os.environ.get("SPACE_ID") else "0.0.0.0",
                server_port=int(os.environ.get("PORT", "7860")),
                max_file_size="12mb")
