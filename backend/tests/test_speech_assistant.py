import uuid
import pytest
from httpx import AsyncClient


async def _register_user(client: AsyncClient, email: str, full_name: str):
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": full_name, "preferred_language": "en"},
    )
    assert res.status_code == 201
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_audio_synthesize_tts_and_tenant_isolation(client: AsyncClient):
    assert (await client.post("/api/v1/audio/synthesize", json={"text": "Hello"})).status_code == 401

    headers_a, _ = await _register_user(client, f"tts.a.{uuid.uuid4().hex[:6]}@example.com", "TTS A")
    headers_b, _ = await _register_user(client, f"tts.b.{uuid.uuid4().hex[:6]}@example.com", "TTS B")

    syn = await client.post(
        "/api/v1/audio/synthesize",
        headers=headers_a,
        json={
            "title": "Kannada Reminder Audio",
            "text": "ನಮಸ್ಕಾರ, ಇದು ನಿಮ್ಮ ನೇಮಕಾತಿ ಜ್ಞಾಪನೆ.",
            "language": "kn",
            "voice_identifier": "kannada_female",
        },
    )
    assert syn.status_code == 201
    asset = syn.json()
    assert asset["is_synthetic_ai"] is True
    assert asset["file_size_bytes"] > 44

    # Owner streams WAV file; User B gets 404
    stream_a = await client.get(f"/api/v1/audio/{asset['id']}/file", headers=headers_a)
    assert stream_a.status_code == 200
    assert stream_a.content[:4] == b"RIFF"

    assert (await client.get(f"/api/v1/audio/{asset['id']}/file", headers=headers_b)).status_code == 404
    assert (await client.delete(f"/api/v1/audio/{asset['id']}", headers=headers_a)).status_code == 204


@pytest.mark.asyncio
async def test_assistant_voice_multilingual_pipeline_requires_confirmation(client: AsyncClient):
    headers, _ = await _register_user(client, f"voice.a.{uuid.uuid4().hex[:6]}@example.com", "Voice User")

    await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "Priya Nair", "phone": "+919845112233", "preferred_language": "hi"},
    )

    # Empty upload without hint -> 400
    empty_res = await client.post("/api/v1/assistant/voice", headers=headers, data={"language": "en"})
    assert empty_res.status_code == 400

    # Hindi voice command with synthesized reply WAV and confirmation gate
    voice_res = await client.post(
        "/api/v1/assistant/voice",
        headers=headers,
        data={
            "transcript_hint": "Call Priya tomorrow at 11 AM in Hindi",
            "language": "hi",
            "synthesize_reply": "true",
        },
        files={"file": ("voice.wav", b"RIFF0000WAVEfmt ", "audio/wav")},
    )
    assert voice_res.status_code == 200
    vdata = voice_res.json()
    assert vdata["detected_language"] in ("en", "hi")
    assert vdata["reply_audio_asset_id"] is not None
    preview = vdata["command_result"]["action_preview"]
    assert preview["action_type"] == "SCHEDULE_CALL"
    assert preview["language"] == "hi"
    assert preview["requires_confirmation"] is True

    # Confirm executes schedule cleanly
    msg_id = vdata["command_result"]["assistant_message"]["id"]
    confirm_res = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers,
        json={"message_id": msg_id, "confirmed": True},
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()["created_schedule_id"] is not None
