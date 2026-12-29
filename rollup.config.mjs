import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import typescript from "@rollup/plugin-typescript";

const isWatching = !!process.env.ROLLUP_WATCH;

export default {
  input: "src/plugin.ts",
  output: {
    file: "com.wdz.rdp-deck.sdPlugin/bin/plugin.js",
    format: "esm",
    sourcemap: isWatching,
  },
  plugins: [
    nodeResolve({
      browser: false,
      exportConditions: ["node"],
      preferBuiltins: true,
    }),
    commonjs(),
    typescript({
      tsconfig: "./tsconfig.json",
      sourceMap: isWatching,
    }),
  ],
  external: (id) => id.startsWith("node:"),
};
