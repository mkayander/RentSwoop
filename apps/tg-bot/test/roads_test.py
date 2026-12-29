"""Small deterministic tests. Add --metro to exercise the local OSM extract."""
from pathlib import Path
import sys
import tempfile
import unittest

import numpy as np
from scipy.sparse import csr_matrix

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import roads

metro = "--metro" in sys.argv
if metro:
    sys.argv.remove("--metro")


def origin(lon, lat, radius=100):
    return {"lon": lon, "lat": lat, "radius": radius}


def request(*origins):
    return {"office": [2.17, 41.39], "beaches": [[2.19, 41.38], [2.21, 41.39]], "origins": origins}


class RoadsTest(unittest.TestCase):
    def test_access_and_speed(self):
        for highway in ("footway", "cycleway", "track", "construction", "path", "steps"):
            self.assertIsNone(roads.rules({"highway": highway}))
        for key in ("access", "motorcar", "motor_vehicle", "vehicle"):
            for value in ("private", "no", "customers", "destination"):
                self.assertIsNone(roads.rules({"highway": "residential", key: value}))
        self.assertIsNone(roads.rules({"highway": "primary", "access:conditional": "no @ night"}))
        self.assertEqual(roads.rules({"highway": "motorway"}), (85, True, False, False))
        self.assertEqual(roads.rules({"highway": "residential", "oneway": "-1"}), (22, False, True, True))
        self.assertEqual(roads.rules({"highway": "primary", "maxspeed": "20"}), (20, True, True, True))

    def test_way_to_directed_graph(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "fixture.osm"
            source.write_text("""<osm version="0.6">
            <node id="1" lat="41.39" lon="2.16"/>
            <node id="2" lat="41.39" lon="2.17"/>
            <node id="3" lat="41.38" lon="2.16"/>
            <node id="4" lat="41.38" lon="2.15"/>
            <way id="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/>
              <tag k="highway" v="residential"/><tag k="oneway" v="yes"/></way>
            <way id="2"><nd ref="1"/><nd ref="4"/>
              <tag k="highway" v="primary"/><tag k="access" v="private"/></way>
            </osm>""")
            handler = roads.Roads()
            handler.apply_file(str(source), locations=True)
            points, local, matrix = handler.graph()
            self.assertEqual(len(points), 3)
            self.assertTrue(local.all())
            self.assertGreater(matrix[0, 1], 0)
            self.assertEqual(matrix[1, 0], 0)

    def test_direction_radius_snap_and_nearest_reachable(self):
        points = np.array([[2.12, 41.39], [2.17, 41.39], [2.19, 41.38], [2.21, 41.39]])
        graph = points, np.ones(4, dtype=bool), csr_matrix([
            [0, 600, 1500, 900], [1800, 0, 0, 0],
            [0, 0, 0, 0], [0, 0, 0, 0]
        ], dtype=float)
        data = request(origin(2.12, 41.39, 0), origin(2.12, 41.39, 600),
                       origin(2.15, 41.39), origin(2.21, 41.39), origin(2.12, 41.39, 5000))
        data["origins"] = list(data["origins"])
        exact, fuzzy, unsnapped, disconnected, too_wide = roads.estimates(data, graph)
        self.assertEqual(exact["office"], {"low": 11, "high": 23, "path": []})
        self.assertEqual(exact["beach"]["path"][-1], [2.21, 41.39])
        self.assertLess(fuzzy["office"]["low"], exact["office"]["low"])
        self.assertGreater(fuzzy["office"]["high"], exact["office"]["high"])
        self.assertNotIn("office", disconnected)
        self.assertEqual(unsnapped, {})
        self.assertEqual(too_wide, {})
        data.update(nearest=True, compare=True)
        a, _, _, b, _ = roads.estimates(data, graph)
        self.assertEqual(a["nearest"]["index"], 0)
        self.assertTrue(a["different"])
        self.assertEqual(a["beach"]["path"][-1], [2.19, 41.38])
        self.assertEqual(b["nearest"], {"index": 1, "km": 0.0})
        data["office"] = None
        self.assertNotIn("office", roads.estimates(data, graph)[0])

    def test_gym_selected_before_routing_and_independent_of_beach(self):
        points = np.array([[2.12, 41.39], [2.17, 41.39], [2.19, 41.38], [2.21, 41.39]])
        graph = points, np.ones(4, dtype=bool), csr_matrix([
            [0, 600, 1500, 900], [1800, 0, 0, 0],
            [0, 0, 0, 0], [0, 0, 0, 0]
        ], dtype=float)
        data = request(origin(2.12, 41.39, 0), origin(2.21, 41.39),
                       origin(2.12, 41.39, 5000), origin(2.15, 41.39))
        data["origins"] = list(data["origins"])
        baseline = roads.estimates(data, graph)
        data.update(gyms=[])
        self.assertEqual(roads.estimates(data, graph), baseline)
        data.update(gyms=[[2.21, 41.39], [2.19, 41.38]])
        exact, colocated, wide, unsnapped = roads.estimates(data, graph)
        self.assertEqual(exact["nearestGym"]["index"], 1)
        self.assertEqual(exact["gym"]["path"][-1], data["gyms"][1])
        self.assertEqual(exact["beach"], baseline[0]["beach"])
        self.assertEqual(exact["beach"]["path"][-1], data["gyms"][0])
        self.assertEqual(colocated["nearestGym"], {"index": 0, "km": 0.0})
        self.assertEqual(colocated["gym"]["path"], [])
        for result in wide, unsnapped:
            self.assertEqual(result["nearestGym"]["index"], 1)
            self.assertNotIn("gym", result)
        data.update(nearest=True, compare=True, gyms=[[2.14, 41.39], [2.17, 41.39]])
        exact = roads.estimates(data, graph)[0]
        self.assertEqual(exact["nearestGym"]["index"], 0)
        self.assertNotIn("gym", exact)  # Closest club has no road snap.
        self.assertEqual(exact["beach"]["path"][-1], data["beaches"][0])
        for bad in (None, [[]], [[True, 41.39]], [[2.19, 42]], [[2.19, 41.38]] * 2001):
            with self.assertRaises(ValueError):
                roads.estimates({**data, "gyms": bad}, graph)

    def test_privacy_mask_survives_simplification(self):
        point = np.array([2.17, 41.39])
        # A long sparse edge passing right through the protected radius.
        path = np.array([[2.12, 41.39], [2.21, 41.39], [2.17, 41.39]])
        self.assertEqual(roads.simplify(path, point), [])
        path = np.column_stack((np.linspace(2.08, 2.17, 500), 41.39 + np.sin(np.arange(500)) * .001))
        self.check_path(roads.simplify(path, point), point)

    def check_path(self, path, office):
        self.assertGreaterEqual(len(path), 2)
        self.assertLessEqual(len(path), 80)
        for a, b in zip(path, path[1:]):
            distance = roads.segment_distance(np.array(a) * roads.SCALE, np.array(b) * roads.SCALE,
                                             np.array([office]) * roads.SCALE)
            self.assertGreater(distance[0], 1000)

    @unittest.skipUnless(metro, "Requires private local Catalonia extract")
    def test_metro_public_points(self):
        # Plaça de Catalunya and synthetic municipal-centre origins.
        data = request(origin(1.81, 41.236), origin(1.975, 41.28), origin(2.01, 41.56),
                       origin(2.11, 41.55), origin(2.44, 41.54))
        data["origins"] = list(data["origins"])
        results = roads.estimates(data, roads.graph_cache())
        self.assertEqual(len(results), 5)
        for result in results:
            self.assertEqual(set(result), {"office", "beach"})
            self.check_path(result["office"]["path"], data["office"])
            self.assertLess(result["office"]["low"], result["office"]["high"])
            self.assertLessEqual(len(result["beach"]["path"]), 80)


if __name__ == "__main__":
    unittest.main()
