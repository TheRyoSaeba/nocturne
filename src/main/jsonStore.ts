import fs from 'node:fs';
import path from 'node:path';

export class JsonStore<T> {
  data: T;
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;

  constructor(
    private readonly file: string,
    fallback: T,
    private readonly delay = 800,
  ) {
    this.data = this.read(file) ?? this.read(`${file}.bak`) ?? fallback;
  }

  private read(file: string): T | null {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        try {
          fs.copyFileSync(file, `${file}.corrupt`);
        } catch {
        }
      }
      return null;
    }
  }

  set(data: T): void {
    this.data = data;
    this.save();
  }

  save(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), this.delay);
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(this.data));
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, `${this.file}.bak`);
      fs.renameSync(temp, this.file);
      this.dirty = false;
    } catch (error) {
      console.error('Could not save', this.file, error);
    }
  }
}
