import logging
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Optional

LOG_FILE = Path("./logs/chronomed.log")
_FORMAT = "[%(asctime)s] %(levelname)s | %(name)s | %(message)s"

_file_handler: Optional[logging.Handler] = None
_file_failed = False


def _get_file_handler() -> Optional[logging.Handler]:
    """One shared handler for every logger, so rotating the file never fights itself on Windows."""
    global _file_handler, _file_failed
    if _file_handler is None and not _file_failed:
        try:
            LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            handler = RotatingFileHandler(LOG_FILE, maxBytes=2_000_000, backupCount=3, encoding="utf-8")
            handler.setFormatter(logging.Formatter(_FORMAT, datefmt="%Y-%m-%d %H:%M:%S"))
            _file_handler = handler
        except OSError:
            _file_failed = True
    return _file_handler


def get_logger(name: str) -> logging.Logger:
    logger = logging.getLogger(name)
    if logger.handlers:
        return logger
    logger.setLevel(logging.INFO)
    stream = logging.StreamHandler(sys.stdout)
    stream.setFormatter(logging.Formatter(_FORMAT, datefmt="%H:%M:%S"))
    logger.addHandler(stream)
    file_handler = _get_file_handler()
    if file_handler is not None:
        logger.addHandler(file_handler)
    return logger