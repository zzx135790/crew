// 自测里看状态、改状态都走 lib/store.mjs：了结的记录可能不在 crew.json 里。
//   node test/state.mjs get <协作目录> '<表达式，如 tasks.T1.state>'      打印 JSON，连单独存的一起看
//   node test/state.mjs edit <协作目录> '<改 s 的语句>' [参数…]             语句里用 argv[0]、argv[1]… 取参数
//   node test/state.mjs poke <协作目录> '<改 s 的语句>'                    同上，但不拿锁直接改 crew.json（只能改还在办的）
import fs from 'node:fs';
import { commit, readState, statePath } from '../lib/store.mjs';
import { whole } from '../lib/cold.mjs';

const [op, dir, code, ...argv] = process.argv.slice(2);
if (op === 'get') console.log(JSON.stringify(new Function('s', `return s.${code}`)(whole(readState(dir))) ?? null));
else if (op === 'edit') commit(dir, (s) => { new Function('s', 'argv', code)(s, argv); });
else if (op === 'poke') {
  const s = JSON.parse(fs.readFileSync(statePath(dir), 'utf8'));
  if (s.active) Object.defineProperty(s, 'tasks', { value: s.active, enumerable: false }); // 分开存的项目里在办的任务叫 active
  new Function('s', code)(s);
  fs.writeFileSync(statePath(dir), JSON.stringify(s, null, 2) + '\n');
} else process.exit(2);
