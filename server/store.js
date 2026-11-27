import fs from 'node:fs';

/**
 * Almacén JSON mínimo con escritura atómica y agrupada.
 * Suficiente para los metadatos de MyCloud (ajustes y enlaces compartidos);
 * los archivos del usuario nunca se copian aquí.
 */
export class JsonStore {
  constructor(file, defaults = {}) {
    this.file = file;
    this.data = structuredClone(defaults);
    this.timer = null;
    try {
      const raw = fs.readFileSync(file, 'utf8');
      this.data = { ...structuredClone(defaults), ...JSON.parse(raw) };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        console.warn(`[mycloud] no se pudo leer ${file}: ${err.message}`);
      }
    }
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, 25);
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error(`[mycloud] no se pudo guardar ${this.file}: ${err.message}`);
    }
  }
}
