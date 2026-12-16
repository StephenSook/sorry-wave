// Khronos publishes an API without a CLI. Resolve the packages from npx's temporary path.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const search = { paths: process.env.PATH.split(path.delimiter) };
const validator = require(require.resolve("gltf-validator", search));
const { MeshoptDecoder } = require(require.resolve("meshoptimizer/decoder", search));

async function validate(file, expected) {
  const bytes = fs.readFileSync(file);
  const { issues } = await validator.validateBytes(bytes, { format: "glb" });
  console.log("Khronos", validator.version(), issues);
  assert.equal(issues.numErrors, 0);

  // Khronos does not inspect EXT_meshopt_compression or EXT_mesh_gpu_instancing.
  const end = 20 + bytes.readUInt32LE(12);
  const model = JSON.parse(bytes.toString("utf8", 20, end));
  const bin = bytes.subarray(end + 8);
  assert(model.extensionsRequired.includes("KHR_mesh_quantization"));
  await MeshoptDecoder.ready;
  let decoded = 0;
  for (const view of model.bufferViews) {
    const ext = view.extensions?.EXT_meshopt_compression;
    if (!ext) continue;
    const { byteOffset = 0, byteLength, count, byteStride, mode, filter } = ext;
    const source = bin.subarray(byteOffset, byteOffset + byteLength);
    assert.equal(source.length, byteLength);
    assert.equal(view.byteLength, count * byteStride);
    MeshoptDecoder.decodeGltfBuffer(
      new Uint8Array(view.byteLength),
      count,
      byteStride,
      source,
      mode,
      filter,
    );
    decoded++;
  }
  assert(decoded > 0);
  const instances = model.nodes.filter((n) => n.extensions?.EXT_mesh_gpu_instancing);
  assert.equal(instances.length, expected ? 1 : 0);
  for (const node of instances) {
    const attrs = node.extensions.EXT_mesh_gpu_instancing.attributes;
    assert.equal(model.accessors[attrs.TRANSLATION].count, expected);
    for (const index of Object.values(attrs)) assert.equal(model.accessors[index].count, expected);
  }
  console.log(`Decoded ${decoded} meshopt views, checked ${expected} marker instances`);
}

validate(process.argv[2], Number(process.argv[3])).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
