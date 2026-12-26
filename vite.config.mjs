import { resolve } from 'node:path';
import { defineConfig, normalizePath } from 'vite';

export default defineConfig(({ mode }) => {
  const debug = mode === 'localpilot';
  const debugDir = 'publish/debug-pilot';
  const pilot = normalizePath(resolve('src/pilot.ts'));
  return {
    build: { outDir: debug ? debugDir : 'dist' },
    plugins: [{
      name: 'isolate-local-pilot',
      enforce: 'pre',
      configResolved(config) {
        if (debug && resolve(config.root,config.build.outDir) !== resolve(config.root,debugDir)) {
          throw new Error('Local pilot builds must stay in '+debugDir);
        }
      },
      resolveId(source) {
        if (!debug && source === './pilot') return '\0disabled-pilot';
      },
      load(id) {
        if (id === '\0disabled-pilot') return 'export const pilot=undefined, pilotTime=undefined, rear=false;';
        if (!debug && normalizePath(id.split('?')[0]) === pilot) {
          this.error('Local pilot source is forbidden outside debug mode');
        }
      }
    }]
  };
});
