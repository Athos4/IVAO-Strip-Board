"""Build the strip board SID lookup from an iATFM db_sid.json export."""
import json
import sys
from collections import defaultdict
from pathlib import Path


def index(procedures):
    result = {}
    for airport, rows in procedures.items():
        by_name = defaultdict(list)
        for row in rows:
            by_name[row["name"]].append(row)
        entries = []
        for name, parts in sorted(by_name.items()):
            runways = {p["runway"].removeprefix("RW") for p in parts if p["runway"]}
            common = set()
            transitions = set()
            ends = defaultdict(set)
            for part in parts:
                fix = next((leg["fix"] for leg in reversed(part["legs"]) if leg["fix"]), None)
                if part["transition"]:
                    transitions.add(fix or part["transition"])
                elif fix and not part["runway"]:
                    common.add(fix)
                elif fix:
                    ends[part["runway"].removeprefix("RW")].add(fix)
            for rwy in sorted(runways or {"ALL"}):
                for point in sorted(transitions or common or ends[rwy]):
                    entries.append([rwy, point, name])
        if entries:
            result[airport] = entries
    return result


if __name__ == "__main__":
    data = index(json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))["procedures"])
    target = Path(__file__).resolve().parents[1] / "ui" / "sids.mjs"
    target.write_text("// Generated from iATFM by tests/build_sids.py\nexport default {\n" +
                      ",\n".join(json.dumps(k)+":"+json.dumps(v, separators=(",",":")) for k,v in sorted(data.items())) +
                      "\n};\n", encoding="utf8")
    print(len(data), "airports,", sum(map(len,data.values())), "matches")
