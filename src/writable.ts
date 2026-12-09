import fs from "fs";
import path from "path";

export interface WriteResult {
  changed: boolean;
  failed: boolean;
}

export class Writable {
  path;
  #absolutePath;

  constructor(filePath: string) {
    this.path = filePath;
    this.#absolutePath = path.resolve(__dirname, "..", filePath);
  }

  abstractValue(): unknown {
    return this.valueOf();
  }

  serialize() {
    return Buffer.from(JSON.stringify(this.abstractValue(), null, 2) + "\n");
  }

  writeWithStatus(): WriteResult {
    const data = this.serialize();
    let fileData: Buffer | null;

    try {
      fileData = fs.readFileSync(this.#absolutePath);
    } catch {
      fileData = null;
    }

    if (fileData !== null && fileData.equals(data)) {
      return { changed: false, failed: false };
    }

    try {
      fs.mkdirSync(path.dirname(this.#absolutePath), { recursive: true });
      fs.writeFileSync(this.#absolutePath, data);
    } catch (err) {
      console.error(err);
      return { changed: false, failed: true };
    }

    console.log(`File '${this.#absolutePath}' saved.`);
    return { changed: true, failed: false };
  }

  write(): boolean {
    return this.writeWithStatus().changed;
  }
}
