import tempfile
import unittest

from app import handle


class Items(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)

    def ask(self, method, path, body=None):
        return handle(self.dir.name, method, path, body or {})

    def test_added_items_are_found_again(self):
        self.assertEqual(self.ask("POST", "/items", {"name": "Tea"})[0], 200)
        self.assertEqual([i["name"] for i in self.ask("GET", "/items?q=te")[1]["items"]], ["Tea"])

    def test_a_list_that_is_cut_says_how_many_there_are(self):
        for n in range(205):
            self.ask("POST", "/items", {"name": f"Box {n}"})
        out = self.ask("GET", "/items")[1]
        self.assertEqual((len(out["items"]), out["total"]), (200, 205))

    def test_a_missing_name_is_explained(self):
        self.assertEqual(self.ask("POST", "/items", {}), (400, {"error": "Give the item a name."}))


if __name__ == "__main__":
    unittest.main()
