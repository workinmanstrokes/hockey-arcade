"""
ollama_commentator.py - Mutant Hockey League commentary via a local Ollama server.
Each request runs in a background thread so the game loop never blocks. If Ollama
is not running (or in the browser build, where threads and localhost are not
available) no commentary appears and the game plays exactly as before.
"""

import json
import sys
import threading
import urllib.request
import urllib.error

OLLAMA_URL = "http://127.0.0.1:11434/api/generate"
MODEL = "qwen2.5-coder:3b"  # the 7b model takes 5-6s per line on CPU, too slow for a goal call
TIMEOUT_SECONDS = 8

_VOICE = "You are a hyped play-by-play announcer for Mutant Hockey League, an arcade game of mutant monsters on ice. "
_RULES = " Shout ONE punchy line of at most 8 words. No quotes, no emojis, do not state the score."


class OllamaCommentator:
    def __init__(self, url=OLLAMA_URL, model=MODEL, timeout=TIMEOUT_SECONDS):
        self.url = url
        self.model = model
        self.timeout = timeout
        self.enabled = sys.platform != "emscripten"

    def goal_async(self, scorer, score_left, score_right, callback):
        """Generate a goal line, then call callback(line) from the worker thread."""
        who = "The home team" if scorer == "left" else "The CPU team"
        return self._start(
            f"{who} just scored. Home {score_left}, CPU {score_right}.", callback)

    def game_over_async(self, score_left, score_right, callback, winner=None):
        """Generate a closing line, then call callback(line) from the worker thread.
        `winner` is "left", "right" or None for a tie (it can differ from the
        score after a shootout)."""
        result = {"left": "The home team wins", "right": "The CPU wins"}.get(winner, "It ends in a tie")
        return self._start(
            f"The game is over. Home {score_left}, CPU {score_right}. {result}.", callback)

    def warm_up(self):
        """Load the model in the background so the first goal is not a cold start."""
        if not self.enabled:
            return None
        # a request with no prompt just loads the model into memory
        thread = threading.Thread(target=self._ask, args=(None, 60), daemon=True)
        thread.start()
        return thread

    def _start(self, situation, callback):
        if not self.enabled:
            return None
        thread = threading.Thread(target=self._run, args=(_VOICE + situation + _RULES, callback), daemon=True)
        thread.start()
        return thread

    def _run(self, prompt, callback):
        line = self._ask(prompt)
        if line:
            callback(line)

    def _ask(self, prompt, timeout=None):
        body = {"model": self.model, "stream": False, "keep_alive": "30m", "options": {"num_predict": 24}}
        if prompt:
            body["prompt"] = prompt
        payload = json.dumps(body).encode()
        req = urllib.request.Request(self.url, payload, {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=timeout or self.timeout) as resp:
                text = json.loads(resp.read().decode()).get("response", "")
        except (urllib.error.URLError, OSError, ValueError):
            return ""
        lines = [ln.strip(" \"'") for ln in text.strip().splitlines() if ln.strip()]
        return lines[0] if lines else ""
