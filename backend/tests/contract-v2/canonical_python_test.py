"""stdlib-only parity check for the immutable Indipay v2 wire digest."""
import hashlib
import json
from pathlib import Path
import unittest

VECTORS = json.loads((Path(__file__).with_name("canonical-vectors.json")).read_text(encoding="utf-8"))
MAX_SAFE_INTEGER = 2**53 - 1


def _reject_surrogates(value):
    if isinstance(value, str):
        if any(0xD800 <= ord(char) <= 0xDFFF for char in value):
            raise TypeError("unpaired Unicode surrogate")
    elif isinstance(value, list):
        for item in value:
            _reject_surrogates(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise TypeError("object keys must be strings")
            _reject_surrogates(key)
            _reject_surrogates(item)


def canonical_json(value):
    _reject_surrogates(value)
    if value is None or isinstance(value, (str, bool)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if isinstance(value, int):
        if abs(value) > MAX_SAFE_INTEGER:
            raise TypeError("integer outside JavaScript safe range")
        return str(value)
    if isinstance(value, float):
        raise TypeError("safe integers only")
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value, key=lambda item: item.encode("utf-16-be"))
        return "{" + ",".join(
            json.dumps(key, ensure_ascii=False, separators=(",", ":")) + ":" + canonical_json(value[key])
            for key in keys
        ) + "}"
    raise TypeError("unsupported canonical JSON value")


def reject_duplicate_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


class CanonicalParityTests(unittest.TestCase):
    def test_vectors_match_canonical_bytes_and_digest(self):
        for vector in VECTORS["vectors"]:
            with self.subTest(vector=vector["name"]):
                canonical = canonical_json(vector["payload"])
                encoded = canonical.encode("utf-8", errors="strict")
                self.assertEqual(canonical, vector["canonicalJson"])
                self.assertEqual(encoded.hex(), vector["utf8Hex"])
                self.assertEqual(hashlib.sha256(encoded).hexdigest(), vector["sha256"])

    def test_rejects_unsupported_types_and_duplicate_keys(self):
        for value in (1.25, 2**53, object(), "\ud800"):
            with self.subTest(value=type(value).__name__), self.assertRaises(TypeError):
                canonical_json(value)
        with self.assertRaises(ValueError):
            json.loads('{"a":1,"a":2}', object_pairs_hook=reject_duplicate_pairs)

    def test_insertion_order_is_irrelevant(self):
        first = {"z": {"b": 2, "a": 1}, "a": ["മലയാളം", "😀"]}
        second = {"a": ["മലയാളം", "😀"], "z": {"a": 1, "b": 2}}
        self.assertEqual(canonical_json(first), canonical_json(second))
        self.assertEqual(hashlib.sha256(canonical_json(first).encode("utf-8")).digest(),
                         hashlib.sha256(canonical_json(second).encode("utf-8")).digest())

    def test_wire_field_contract(self):
        required = {"contractVersion", "paymentReference", "applicationReference", "leadId", "offerId",
                    "offerVersion", "service", "department", "staff", "amountPaise", "currency",
                    "paymentTimestamp", "ledgerReference", "environment"}
        payload = VECTORS["vectors"][0]["payload"]
        self.assertEqual(set(payload), required)
        self.assertEqual(payload["contractVersion"], "indipay-jaytrade-registration-confirmation-v2")
        self.assertIsInstance(payload["amountPaise"], int)
        self.assertEqual(payload["currency"], "INR")
        self.assertEqual(payload["environment"], "SYNTHETIC")


if __name__ == "__main__":
    unittest.main(verbosity=2)
