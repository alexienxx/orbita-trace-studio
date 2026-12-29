"""Run in a disposable directory. No external resources or personal data."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "sdk"))
from orbita import observe


def quantities(count):
    return [1 + (n % 11) for n in range(count)]


def price(items):
    return sum(quantity * 310 for quantity in items)


def checkout():
    return price(quantities(100000))


if __name__ == "__main__":
    try:
        with observe("checkout.ndjson", {__file__: "work"}, run="Checkout") as session:
            total = checkout()
    except FileExistsError:
        raise SystemExit("checkout.ndjson already exists. Use a fresh directory to keep the previous run.") from None
    if session.stopped:
        raise SystemExit("Capture incomplete")
    print("Open checkout.ndjson in ORBITA")
