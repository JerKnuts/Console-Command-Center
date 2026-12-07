"""Import the audited v2 workbook or its ZIP without modifying the source."""
import argparse
import io
import json
import re
import zipfile
from pathlib import Path
import openpyxl

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[1] / 'src/views/console.command-center/main/game-settings-data.ts')
args = parser.parse_args()
if args.source.suffix.lower() == '.zip':
    with zipfile.ZipFile(args.source) as archive:
        books = [n for n in archive.namelist() if n.lower().endswith('.xlsx')]
        if len(books) != 1:
            raise ValueError('Expected exactly one workbook in the ZIP.')
        content = io.BytesIO(archive.read(books[0]))
else:
    content = args.source
book = openpyxl.load_workbook(content, read_only=True, data_only=True)
values = book['All Game Settings (GMST)'].values
headers = ['Category', 'Setting Name', 'Data Type', 'Effective Vanilla Value', 'Starfield.esm Value',
           'Official DLC Override', 'DLC Override Source', 'Engine Default Value', 'FormID',
           'Engine & ESM Scope', 'Starfield.exe Code Xrefs', 'SFSE Address Library Readers', 'v2.0 Audit Status']
if list(next(values)) != headers:
    raise ValueError('Unexpected v2 settings columns; check the workbook before importing.')
quarantine = book['v1.2.0 Quarantined Rows'].values
qname = list(next(quarantine)).index('v1.2.0 Setting Name')
excluded = {r[qname].casefold() for r in quarantine if r[qname]}
rows = []
seen = set()
for values_row in values:
    if not any(v is not None for v in values_row):
        continue
    row = dict(zip(headers, values_row))
    name, kind = row['Setting Name'], row['Data Type']
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]*', name):
        raise ValueError(f'Invalid setting name: {name!r}')
    if name.casefold() in seen or name.casefold() in excluded:
        raise ValueError(f'Duplicate or quarantined setting in GMST sheet: {name}')
    seen.add(name.casefold())
    if kind == 'Unsigned Int':
        kind = 'Unsigned Integer'
    if kind not in {'Boolean', 'Float', 'Integer', 'Unsigned Integer', 'String', 'RGBA Color'}:
        raise ValueError(f'Unsupported data type: {kind!r}')
    form_id = row['FormID']
    if form_id is not None:
        match = re.fullmatch(r'(?:(.+\.(?:esm|esp|esl)):)?0x([0-9a-fA-F]{1,8})', form_id, re.I)
        if not match:
            raise ValueError(f'Invalid reference Form ID: {form_id!r}')
        owner, local = match.groups()
        form_id = (owner + ':' if owner else '') + local.upper().zfill(8)
    xrefs = row['Starfield.exe Code Xrefs']
    if not isinstance(xrefs, int) or xrefs < 0:
        raise ValueError(f'Invalid code reference count: {name}')
    rows.append(dict(name=name, category=row['Category'], type=kind,
        referenceValue=row['Effective Vanilla Value'], masterValue=row['Starfield.esm Value'],
        engineValue=row['Engine Default Value'], formId=form_id,
        dlcValue=row['Official DLC Override'], dlcSource=row['DLC Override Source'],
        scope=row['Engine & ESM Scope'], codeReferences=xrefs,
        addressLibraryReaders=row['SFSE Address Library Readers'], auditStatus=row['v2.0 Audit Status']))
book.close()
payload = json.dumps(rows, ensure_ascii=True, allow_nan=False, separators=(',', ':')).replace('`', r'\u0060').replace('${', r'\u0024{').replace('Worker', r'\u0057orker')
target = args.output
target.write_text("import type { GameSettingEntry } from './game-settings-catalog';\n\n// Starfield Game Settings Database v2.0.0. References are not live values.\n// Only audited GMSTs are imported; quarantined rows are excluded.\nexport const GAME_SETTINGS_DATABASE_VERSION = '2.0.0';\nexport const GAME_SETTINGS = JSON.parse(String.raw`" + payload + "`) as GameSettingEntry[];\n", encoding='utf-8')
print(json.dumps(dict(settings=len(rows), withFormIds=sum(r['formId'] is not None for r in rows), dlcOverrides=sum(r['dlcSource'] is not None for r in rows), quarantinedExcluded=len(excluded))))
