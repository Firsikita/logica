#!/usr/bin/env python3
"""Offline compilation of Portal 14/15 with the EXACT compiler in logica3.zip.

This validates Logica -> SQL translation, NOT DuckDB execution. Browser runtime
must still be checked with the network dependencies available.
"""
from __future__ import annotations

from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import json
from zipfile import ZipFile
import re
import sys

ROOT = Path(__file__).resolve().parent
EXPECTED_LEVEL_HASHES = {
    'Level14.json': '7a06fd322819543169817d89e1ec245f71eb44c322f399191b5346277238145a',
    'Level15.json': '8723801548a82918d4b6cee94e8858c32f8e656b21fb574c3203b4e51134b263',
}
SUFFIX = '''
@Ground(Robot);
RobotJson(robot_name:, desire: RecordAsJson(desire), memory:) :-
  Robot(robot_name:, desire:, memory:);
'''


def main():
    for filename, expected in EXPECTED_LEVEL_HASHES.items():
        actual = sha256((ROOT / filename).read_bytes()).hexdigest()
        if actual != expected:
            raise AssertionError(f'{filename} does not match the expected level content')
        print(f'OK: {filename} matches the approved version (SHA-256)')

    level15 = json.loads((ROOT / 'Level15.json').read_text())
    names = {b['name'] for b in level15['beacons']}
    assert not names.intersection({'BlueLaunch', 'OrangeLaunch', 'GammaStandby'})
    assert len(level15['robots']) == 3 and len(level15['areas']) == 1
    print('OK: Level15 uses no predefined launch/standby beacons')

    with TemporaryDirectory(prefix='logica-portal-validation-') as temp:
        # Extract compiler directly from the archive that the game loads.
        with ZipFile(ROOT / 'logica3.zip') as z:
            z.extractall(temp)
        sys.path.insert(0, temp)
        from logica.parser_py import parse
        from logica.compiler import universe

        for name in ('portal_preset.l', 'portal_guns.l'):
            source = (ROOT / name).read_text()
            if re.search(r'\bCost\s*\(', source):
                raise AssertionError(f'{name} contains a precomputed Cost table')
            program = '@Engine("duckdb");\n' + source + SUFFIX
            rules = parse.ParseFile(program)['rule']
            sql = universe.LogicaProgram(rules).FormattedPredicateSql('RobotJson')
            if 'NOT Placing.logica_value' in sql or re.search(r'\bPlacing\.logica_value\b', sql):
                raise AssertionError(f'{name} contains the invalid Placing SQL identifier')
            if 'ROW_TO_JSON(Robot.desire)' not in sql:
                raise AssertionError(f'{name} has no RobotJson desire output')
            if 'logica_home.NewMemory' not in sql:
                raise AssertionError(f'{name} has no memory persistence')
            print(f'OK: {name}: browser-bundled Logica compiler generated {len(sql):,} chars SQL')

    print('PASS: geometry unchanged and both reference programs compile.')
    print('NOTE: DuckDB WASM execution was NOT verified by this script.')


if __name__ == '__main__':
    main()
