from rest_framework.views import exception_handler


def api_exception_handler(exc, context):
    """Always return {"detail": "..."} so the frontend can show one message."""
    response = exception_handler(exc, context)
    if response is not None and isinstance(response.data, dict) and "detail" not in response.data:
        parts = []
        for field, msgs in response.data.items():
            if isinstance(msgs, (list, tuple)):
                msgs = " ".join(str(m) for m in msgs)
            parts.append(f"{field}: {msgs}" if field != "non_field_errors" else str(msgs))
        response.data = {"detail": " ".join(parts), "errors": response.data}
    elif response is not None and isinstance(response.data, list):
        response.data = {"detail": " ".join(str(m) for m in response.data)}
    return response
