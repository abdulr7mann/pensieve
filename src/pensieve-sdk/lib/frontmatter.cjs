'use strict';
/**
 * frontmatter.cjs — YAML-frontmatter subset parse/stringify/get/set.
 * Strict subset by design (our templates write it, our parser reads it):
 * nested maps (2-space indent), scalar lists, quoted/bare scalars.
 * No anchors, no flow collections, no block scalars.
 */

function parseScalar(raw) {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === '[]') return [];   // emitYaml emits empty arrays in flow form —
  if (s === '{}') return {};   // the subset must round-trip what it writes
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function stripComment(line) {
  // strip ' #...' from unquoted values
  let inS = false, inD = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" && !inD) inS = !inS;
    else if (c === '"' && !inS) inD = !inD;
    else if (c === '#' && !inS && !inD && i > 0 && line[i - 1] === ' ') {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseYaml(yamlText) {
  const lines = yamlText.split('\n');
  const root = {};
  // stack entries: { indent, value } where value is the container object/array
  const stack = [{ indent: -1, value: root }];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.match(/^ */)[0].length;
    const content = stripComment(line.slice(indent)).replace(/\s+$/, '');
    if (!content) continue;

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1].value;

    if (content.startsWith('- ')) {
      if (!Array.isArray(parent)) throw new Error(`list item outside list at line ${i + 1}`);
      parent.push(parseScalar(content.slice(2)));
      continue;
    }

    const m = /^([^:]+):(?:\s+(.*))?$/.exec(content);
    if (!m) throw new Error(`cannot parse yaml line ${i + 1}: ${content}`);
    const key = m[1].trim();
    const rawVal = m[2];

    if (rawVal !== undefined && rawVal.trim() !== '') {
      if (typeof parent !== 'object' || Array.isArray(parent)) throw new Error(`map entry in non-map at line ${i + 1}`);
      parent[key] = parseScalar(rawVal);
    } else {
      // look ahead: next meaningful line decides map vs list
      let child = {};
      for (let j = i + 1; j < lines.length; j++) {
        const nl = lines[j];
        if (!nl.trim() || nl.trim().startsWith('#')) continue;
        const nIndent = nl.match(/^ */)[0].length;
        const nContent = nl.slice(nIndent).trim();
        if (nIndent > indent || (nIndent === indent && nContent.startsWith('- '))) {
          if (nContent.startsWith('- ')) child = [];
        }
        break;
      }
      if (typeof parent !== 'object' || Array.isArray(parent)) throw new Error(`map entry in non-map at line ${i + 1}`);
      parent[key] = child;
      stack.push({ indent, value: child });
    }
  }
  return root;
}

function needsQuote(s) {
  return (
    s === '' ||
    /^[\s\-?:,[\]{}#&*!|>'"%@`]/.test(s) ||
    /[:#]/.test(s) ||
    /\s$/.test(s) ||
    /^(null|true|false|~|-?\d+(\.\d+)?)$/i.test(s)
  );
}

function scalarToYaml(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  const s = String(v);
  if (needsQuote(s)) return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
  return s;
}

function emitYaml(obj, indent, out) {
  const pad = ' '.repeat(indent);
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) {
      if (v.length === 0) { out.push(`${pad}${k}: []`); continue; }
      out.push(`${pad}${k}:`);
      for (const item of v) out.push(`${pad}  - ${scalarToYaml(item)}`);
    } else if (v !== null && typeof v === 'object') {
      out.push(`${pad}${k}:`);
      emitYaml(v, indent + 2, out);
    } else {
      out.push(`${pad}${k}: ${scalarToYaml(v)}`);
    }
  }
  return out;
}

const FENCE = /^---\s*$/;

function split(text) {
  const lines = String(text).split('\n');
  if (!FENCE.test(lines[0])) return { yaml: null, body: String(text) };
  for (let i = 1; i < lines.length; i++) {
    if (FENCE.test(lines[i])) {
      return { yaml: lines.slice(1, i).join('\n'), body: lines.slice(i + 1).join('\n') };
    }
  }
  return { yaml: null, body: String(text) };
}

function parse(text) {
  const { yaml, body } = split(text);
  if (yaml === null) return { data: {}, body };
  return { data: parseYaml(yaml), body: body.replace(/^\n/, '') };
}

function stringify(data, body) {
  const out = emitYaml(data, 0, []);
  const b = body === undefined ? '' : String(body);
  return '---\n' + out.join('\n') + '\n---\n' + (b.startsWith('\n') || b === '' ? b : '\n' + b);
}

function getPath(obj, path) {
  let cur = obj;
  for (const part of String(path).split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function get(text, path) {
  return getPath(parse(text).data, path);
}

function set(text, path, value) {
  const { data, body } = parse(text);
  const parts = String(path).split('.');
  let cur = data;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === null || typeof cur[parts[i]] !== 'object' || Array.isArray(cur[parts[i]])) {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
  return stringify(data, body);
}

module.exports = { parse, stringify, get, set, split, parseYaml, emitYaml };
