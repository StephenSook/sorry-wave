// The Convex bundler compiles an imported .wasm file into a WebAssembly.Module
// (node_modules/convex/docs/functions/runtimes.mdx, "Running WebAssembly").
declare module "*.wasm" {
  const mod: WebAssembly.Module;
  export default mod;
}
