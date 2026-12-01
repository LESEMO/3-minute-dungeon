// 랭킹 자동 검사 (Node): node ranking.test.cjs
// 같은 검사를 브라우저에서는 ranking.test.html로 실행한다.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const Core = require('./ranking/ranking-core.js');
const Service = require('./ranking/ranking-service.js');
const MemoryStore = require('./ranking/ranking-memory-store.js');
const runRankingSpec = require('./ranking/ranking.spec.js');
const themeContext = vm.createContext({});
vm.runInContext(fs.readFileSync('theme-art.js', 'utf8') + '\nthis.ids = DUNGEON_THEMES.map(t => t.id);', themeContext);
runRankingSpec({ assert, Core, Service, MemoryStore, themeIds: Array.from(themeContext.ids), log: console.log })
  .then(n => console.log(`ranking: ${n} checks passed`))
  .catch(e => { console.error(e); process.exit(1); });
