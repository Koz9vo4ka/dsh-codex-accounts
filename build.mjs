import { build } from 'esbuild';
await build({ entryPoints: ['src/index.js'], outfile: 'lib/index-0.3.4.js', bundle: true, packages: 'external', platform: 'node', format: 'esm', target: 'node22', sourcemap: true, legalComments: 'inline' });
console.log('Built lib/index-0.3.4.js');
