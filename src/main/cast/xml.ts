export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name] ?? whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);

export function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '', attrs: {}, children: [], text: '' };
  const stack = [root];
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|</g;
  for (const match of source.matchAll(token)) {
    const [, cdata, close, open, attributes, selfClosing, text] = match;
    const parent = stack[stack.length - 1];
    if (cdata !== undefined) parent.text += cdata;
    else if (text !== undefined) parent.text += decodeXml(text);
    else if (close !== undefined) {
      const at = stack.map((n) => n.name).lastIndexOf(local(close));
      if (at > 0) stack.length = at;
    } else if (open !== undefined) {
      const node: XmlNode = { name: local(open), attrs: {}, children: [], text: '' };
      for (const attr of attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        node.attrs[local(attr[1])] = decodeXml(attr[2] ?? attr[3]);
      }
      parent.children.push(node);
      if (!selfClosing && stack.length < 64) stack.push(node);
    }
  }
  return root;
}

export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (child.name === name) out.push(child);
    findAll(child, name, out);
  }
  return out;
}

export const find = (node: XmlNode, name: string): XmlNode | undefined => findAll(node, name)[0];

export const textOf = (node: XmlNode | undefined, name: string): string =>
  (node && find(node, name)?.text.trim()) || '';

export const childText = (node: XmlNode, name: string): string =>
  node.children.find((c) => c.name === name)?.text.trim() ?? '';
