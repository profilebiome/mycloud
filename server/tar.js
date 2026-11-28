import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Extractor tar.gz mínimo, sin dependencias ni herramientas externas.
 *
 * Soporta lo que produce `tar -czf` en cualquier sistema: ficheros, carpetas,
 * enlaces simbólicos (se ignoran), nombres largos GNU ('L') y cabeceras pax
 * ('x'). Cualquier entrada que intente salir del destino aborta la extracción.
 */
const MAX_ARCHIVE_BYTES = 200 * 1024 * 1024;

function readString(buffer, offset, length) {
  const slice = buffer.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return (end === -1 ? slice : slice.subarray(0, end)).toString('utf8');
}

function readOctal(buffer, offset, length) {
  const text = readString(buffer, offset, length).trim();
  if (!text) return 0;
  const value = Number.parseInt(text, 8);
  return Number.isFinite(value) ? value : 0;
}

export async function extractTarGz(archivePath, destination) {
  const raw = await fsp.readFile(archivePath);
  if (raw.length > MAX_ARCHIVE_BYTES) throw new Error('El paquete es demasiado grande');
  const tar = zlib.gunzipSync(raw);
  const root = path.resolve(destination);
  await fsp.mkdir(root, { recursive: true });

  let offset = 0;
  let pendingPath = '';
  let entries = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const dataStart = offset + 512;
    const data = tar.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === 'L') {
      pendingPath = data.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (type === 'x' || type === 'g') {
      const text = data.toString('utf8');
      const match = /(?:^|\n)\d+ path=([^\n]+)/.exec(text);
      if (match && !pendingPath) pendingPath = match[1];
      continue;
    }

    const entryPath = pendingPath || (prefix ? `${prefix}/${name}` : name);
    pendingPath = '';
    const clean = entryPath.replace(/^\.\/+/, '').replace(/^\/+/, '');
    if (!clean || clean === '.') continue;

    const target = path.resolve(root, clean);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new Error(`El paquete intenta escribir fuera del destino: ${entryPath}`);
    }

    if (type === '5') {
      await fsp.mkdir(target, { recursive: true });
      continue;
    }
    if (type !== '0' && type !== '7') continue; // enlaces y dispositivos: se ignoran

    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, data);
    entries += 1;
  }

  if (!entries) throw new Error('El paquete no contiene archivos');
  return entries;
}
