// Bun 1.2 lacks Web Streams compression; @openwork/workbook uses it for XLSX.
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { TransformStream } from "node:stream/web";

function zlibTransform(mode: "deflate" | "inflate") {
  const chunks: Uint8Array[] = [];
  const stream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk) {
      chunks.push(chunk);
    },
    flush(controller) {
      const input = Buffer.concat(chunks);
      controller.enqueue(new Uint8Array(mode === "deflate" ? deflateRawSync(input) : inflateRawSync(input)));
    },
  });
  return { readable: stream.readable, writable: stream.writable };
}

if (!("CompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "CompressionStream", {
    value: class {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor() {
        const stream = zlibTransform("deflate");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    },
  });
}
if (!("DecompressionStream" in globalThis)) {
  Object.defineProperty(globalThis, "DecompressionStream", {
    value: class {
      readable: ReadableStream<Uint8Array>;
      writable: WritableStream<Uint8Array>;
      constructor() {
        const stream = zlibTransform("inflate");
        this.readable = stream.readable;
        this.writable = stream.writable;
      }
    },
  });
}
