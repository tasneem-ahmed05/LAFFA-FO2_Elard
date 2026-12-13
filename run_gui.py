"""Person 4 — GUI Integration: local Mission Control launcher."""
import uvicorn

if __name__ == "__main__":
    uvicorn.run("gui.app:app", host="127.0.0.1", port=8765, workers=1)
