#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Find what our extensions rely on inside GNOME Shell, and check it against a shell version.

Works on unpacked shell JavaScript, without running a shell:

    gresource list   /usr/lib/gnome-shell/libshell-NN.so
    gresource extract <lib> /org/gnome/shell/ui/panel.js > <dir>/ui/panel.js

Reports, comparing a BASE shell tree (the version the code was written for)
with a TARGET tree (the version we want to support):

  imports    shell modules we import that no longer exist, or no longer export a name
  members    private members (._name on a foreign object) whose definition disappeared
             or moved to another file
  overrides  methods we replace or wrap whose body changed, or that are gone
  gi         version-pinned GObject-introspection imports

Usage: scan-private.py --base DIR --target DIR [--third-party DIR ...] [--json OUT] SRC...
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path


def strip(src, keep_strings):
    """Blank out comments (and string contents unless keep_strings), keeping line numbers."""
    out, i, n, state = [], 0, len(src), 'code'
    while i < n:
        c, d = src[i], src[i + 1] if i + 1 < n else ''
        if state == 'code':
            if c == '/' and d == '/':
                state = 'line'; out.append('  '); i += 2; continue
            if c == '/' and d == '*':
                state = 'block'; out.append('  '); i += 2; continue
            if c in '\'"`':
                state = c
            out.append(c)
        elif state == 'line':
            if c == '\n':
                state = 'code'; out.append(c)
            else:
                out.append(' ')
        elif state == 'block':
            if c == '*' and d == '/':
                state = 'code'; out.append('  '); i += 2; continue
            out.append(c if c == '\n' else ' ')
        else:                                   # inside a string or template literal
            if c == '\\':
                out.append(src[i:i + 2] if keep_strings else '  '); i += 2; continue
            if c == state:
                state = 'code'; out.append(c)
            else:
                out.append(c if keep_strings or c == '\n' else ' ')
        i += 1
    return ''.join(out)


def load_tree(root):
    return {p.relative_to(root).as_posix(): strip(p.read_text(errors='replace'), True)
            for p in Path(root).rglob('*.js')}


def definitions(tree):
    """name -> set of files that define it as a method, accessor, field or assigned property."""
    defs = defaultdict(set)
    pat = re.compile(r'(?m)(?:^\s*(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?\*?(_?[A-Za-z]\w*)\s*\([^)]*\)\s*\{'
                     r'|(?:this|\w+)\.(_[A-Za-z]\w*)\s*=[^=]'
                     r'|^\s*(_[A-Za-z]\w*)\s*[:=;])')
    for rel, text in tree.items():
        for m in pat.finditer(text):
            defs[m.group(1) or m.group(2) or m.group(3)].add(rel)
    return defs


def method_body(text, name):
    m = re.search(r'(?m)^\s*(?:static\s+)?(?:async\s+)?' + re.escape(name) + r'\s*\([^)]*\)\s*\{', text)
    if not m:
        return None
    depth, i = 0, m.end() - 1
    while i < len(text):
        if text[i] == '{':
            depth += 1
        elif text[i] == '}':
            depth -= 1
            if depth == 0:
                return re.sub(r'\s+', ' ', text[m.start():i + 1]).strip()
        i += 1
    return None


def exports(text):
    names = set(re.findall(r'(?m)^export\s+(?:async\s+)?(?:const|let|var|function\*?|class)\s+(\w+)', text))
    for group in re.findall(r'(?m)^export\s*\{([^}]*)\}', text):
        names.update(x.split(' as ')[-1].strip() for x in group.split(',') if x.strip())
    return names


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--base', required=True)
    ap.add_argument('--target', required=True)
    ap.add_argument('--third-party', action='append', default=[])
    ap.add_argument('--json')
    ap.add_argument('src', nargs='+')
    a = ap.parse_args()

    base, target = load_tree(a.base), load_tree(a.target)
    dbase, dtarget = definitions(base), definitions(target)
    third = defaultdict(set)
    for d in a.third_party:
        for name, files in definitions(load_tree(d)).items():
            third[name].add(Path(d).name)

    ours = {}
    for s in a.src:
        for p in sorted(Path(s).rglob('*.js')):
            ours[p.as_posix()] = p.read_text()
    own_defs = definitions({k: strip(v, True) for k, v in ours.items()})

    report = {'imports': [], 'gi': [], 'members': [], 'overrides': [], 'counts': {}}
    uses = defaultdict(list)                    # private name -> [file:line receiver]
    overrides = []
    for path, raw in ours.items():
        code, with_strings = strip(raw, False), strip(raw, True)
        short = '/'.join(Path(path).parts[-2:])
        for m in re.finditer(r"""from\s+['"]resource:///org/gnome/shell/([\w/]+\.js)['"]""", with_strings):
            mod = m.group(1)
            stmt = with_strings[with_strings.rfind('import', 0, m.start()):m.start()]
            names = [x.split(' as ')[0].strip() for x in re.findall(r'\{([^}]*)\}', stmt) for x in x.split(',') if x.strip()]
            if mod not in target:
                report['imports'].append({'file': short, 'module': mod, 'problem': 'module is gone'})
            else:
                missing = [nm for nm in names if nm not in exports(target[mod])]
                if missing:
                    report['imports'].append({'file': short, 'module': mod, 'problem': 'no longer exports ' + ', '.join(missing)})
        for m in re.finditer(r"""['"](gi://\w+\?version=[\w.]+)['"]""", with_strings):
            report['gi'].append({'file': short, 'import': m.group(1)})
        for m in re.finditer(r'([\w$\]\)]+)\s*\??\.\s*(_[A-Za-z]\w*)', code):
            if m.group(1) in ('this', 'super'):
                continue
            line = code.count('\n', 0, m.start()) + 1
            uses[m.group(2)].append(f'{short}:{line} {m.group(1)}')
        for m in re.finditer(r"overrideMethod\(\s*([^,]+?),\s*'([^']+)'", with_strings):
            overrides.append((short, with_strings.count('\n', 0, m.start()) + 1, m.group(1).strip(), m.group(2)))

    for name, where in sorted(uses.items()):
        if name in dbase:
            if name not in dtarget:
                state = 'GONE'
            elif dbase[name] - dtarget[name] and not (dbase[name] & dtarget[name]):
                state = 'MOVED'
            elif dbase[name] - dtarget[name]:
                state = 'fewer definitions'
            else:
                state = 'ok'
            owner = 'shell'
        elif name in third:
            state, owner = 'n/a', 'third-party: ' + ', '.join(sorted(third[name]))
        elif name in own_defs:
            state, owner = 'n/a', 'ours'
        else:
            state, owner = 'unknown', 'unresolved'
        report['members'].append({'name': name, 'owner': owner, 'state': state, 'uses': len(where),
                                  'base_files': sorted(dbase.get(name, [])), 'target_files': sorted(dtarget.get(name, [])),
                                  'where': where[:6]})

    for short, line, target_expr, method in overrides:
        files = sorted(dbase.get(method, []))
        # narrow to the file that declares the class being patched, when the site names one
        cls = re.search(r'(\w+)\.prototype$', target_expr)
        if cls:
            owners = [f for f in files if re.search(r'\bclass\s+' + cls.group(1) + r'\b', base[f])]
            files = owners or files
        entry = {'site': f'{short}:{line}', 'on': target_expr, 'method': method, 'state': 'not a shell method', 'files': files}
        changed, gone, same = [], [], []
        for f in files:
            b = method_body(base[f], method)
            t = method_body(target[f], method) if f in target else None
            (gone if t is None else same if b == t else changed).append(f)
        if files:
            entry['state'] = 'GONE' if gone and not (same or changed) else 'BODY CHANGED' if changed else 'ok'
            entry['changed_in'], entry['gone_from'] = changed, gone
        report['overrides'].append(entry)

    shell = [m for m in report['members'] if m['owner'] == 'shell']
    report['counts'] = {
        'private members used': len(report['members']),
        'of the shell': len(shell),
        'shell members gone': sum(m['state'] == 'GONE' for m in shell),
        'shell members moved': sum(m['state'] == 'MOVED' for m in shell),
        'third-party': sum(m['owner'].startswith('third') for m in report['members']),
        'ours': sum(m['owner'] == 'ours' for m in report['members']),
        'unresolved': sum(m['owner'] == 'unresolved' for m in report['members']),
        'override sites': len(report['overrides']),
        'overrides gone': sum(o['state'] == 'GONE' for o in report['overrides']),
        'overrides with changed body': sum(o['state'] == 'BODY CHANGED' for o in report['overrides']),
        'broken imports': len(report['imports']),
        'version-pinned gi imports': len(report['gi']),
    }
    if a.json:
        Path(a.json).write_text(json.dumps(report, indent=1) + '\n')
    for k, v in report['counts'].items():
        print(f'{v:5}  {k}')
    for i in report['imports']:
        print(f"IMPORT   {i['file']}: {i['module']} — {i['problem']}")
    for g in report['gi']:
        print(f"GI       {g['file']}: {g['import']}")
    for m in report['members']:
        if m['state'] in ('GONE', 'MOVED'):
            print(f"MEMBER   {m['state']:5} {m['name']} (was in {', '.join(m['base_files'])}; now {', '.join(m['target_files']) or 'nowhere'}) — {m['where'][0]}")
    for o in report['overrides']:
        if o['state'] != 'ok':
            print(f"OVERRIDE {o['state']:12} {o['on']}.{o['method']} at {o['site']} {o.get('changed_in') or o.get('gone_from') or ''}")
    for m in report['members']:
        if m['owner'] == 'unresolved':
            print(f"UNKNOWN  {m['name']} — {m['where'][0]}")


if __name__ == '__main__':
    main()
