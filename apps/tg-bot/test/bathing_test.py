"""Offline checks for the optional ACA + OSM bathing site join."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import bathing


class BathingTests(unittest.TestCase):
    def test_annual_grades(self):
        rows = ["BARCELONA de la Barceloneta Excel·lent", "BARCELONA de Llevant Insuficient",
                "BARCELONA de Sant Miquel Tancada", "BARCELONA del Bogatell Bona"]
        self.assertEqual(bathing.classify(["2026", *rows]), {"barcelona de la barceloneta"})
        with self.assertRaises(ValueError):
            bathing.classify(["2025", *rows])

    def test_exact_site_and_municipality(self):
        sites = {"barcelona de sant sebastia"}
        tags = {"name": "Platja de Sant Sebastià"}
        self.assertEqual(bathing.match(tags, 2.189, 41.37, sites),
                         ("Platja de Sant Sebastià", "Barcelona"))
        self.assertIsNone(bathing.match(tags, 1.814, 41.23, sites))
        self.assertIsNone(bathing.match(tags, 2.189, 41.75, sites))
        self.assertIsNone(bathing.match(tags, 2.189, 41.37, {"barcelona de sant"}))

    def test_restrictions(self):
        for key, value in (("access", "private"), ("swimming", "no"), ("foot", "no"),
                           ("fee", "yes"), ("access:conditional", "no @ (winter)")):
            tags = {"name": "Platja de Sant Sebastià", key: value}
            self.assertIsNone(bathing.match(tags, 2.189, 41.37, {"barcelona de sant sebastia"}))

    def test_aggregate_requires_both_sectors(self):
        tags = {"name": "Platja de Gavà"}
        sites = {"gava de gava 1"}
        self.assertIsNone(bathing.match(tags, 2.03, 41.27, sites))
        sites.add("gava de gava 2")
        self.assertTrue(bathing.match(tags, 2.03, 41.27, sites))

    def test_incomplete_refresh_preserves_cache(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            out = root / "bathing.json"
            out.write_text("unchanged")
            with patch.object(bathing, "official_sites", return_value=set()), \
                    patch.object(bathing, "collect", return_value=[]), \
                    self.assertRaises(ValueError):
                bathing.main(root)
            self.assertEqual(out.read_text(), "unchanged")


if __name__ == "__main__":
    unittest.main()
