'use strict';
// Optional, separately installed service. The staging API remains AF_UNIX only.
// Its sole input is a bounded list of indexes into a static, public vocabulary.
// Never proxy user strings, fields, account details or request headers.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vocabulary = require(fs.existsSync(path.join(__dirname, 'writing-public.json'))
  ? './writing-public.json' : '../artifacts/api-server/src/lib/writing-public.json');
const socketPath = '/run/sbstage-ai/ai.sock';
const model = '@cf/google/gemma-4-26b-a4b-it';
const modes = { make:'vehicle make', material:'construction material', project:'public project name' };

function prompt(input) {
  if (!input || Object.keys(input).sort().join() !== 'ids,kind,version' ||
      input.version !== vocabulary.version || typeof input.kind !== 'string' ||
      !Object.hasOwn(modes, input.kind) || !Array.isArray(input.ids) ||
      input.ids.length < 1 || input.ids.length > 4) return null;
  const { hints, labels } = vocabulary[input.kind];
  if (!input.ids.every(i => Number.isInteger(i) && i >= 0 && i < hints.length)) return null;
  const words = input.ids.map(i => hints[i]).join(' ');
  const choices = labels.map((s,i) => (i+1)+'. '+s).join('\n');
  return {
    messages: [
      { role:'system', content:'Choose likely spelling matches for the indicated category from this fixed list. The hints are approximate Azerbaijani, Russian or transliterated words. Return only one to three ranked positive integer indexes separated by commas. Return 0 when uncertain or a word is unrelated. Do not explain.' },
      { role:'user', content:modes[input.kind]+' hints: '+words+'\n'+choices },
    ],
    max_completion_tokens:48,
    temperature:0,
  };
}

function parseResult(body, category) {
  const result = body?.result;
  const content = result?.choices?.[0]?.message?.content ?? result?.response;
  const text = typeof content === 'string' ? content.trim() : '';
  const usage = result?.usage;
  const input = usage?.prompt_tokens ?? usage?.input_tokens;
  const output = usage?.completion_tokens ?? usage?.output_tokens;
  const measured = Number.isSafeInteger(input) && input > 0 && Number.isSafeInteger(output) && output >= 0;
  const cost = measured ? Math.ceil((input * 9091 + output * 27273) / 1000) / 1000 : null;
  if (body?.success !== true || !/^(?:0|[1-9]\d?(?:,\s*[1-9]\d?){0,2})$/.test(text)) {
    return { state:'invalid', cost };
  }
  const indices = text === '0' ? [] : [...new Set(text.split(',').map(i=>Number(i)-1))];
  if (indices.some(i => i >= vocabulary[category].labels.length)) return { state:'invalid', cost };
  return { state:'ok', indices, cost };
}

async function infer(input, account, token, request = fetch) {
  const body = prompt(input);
  if (!body) return { state:'rejected' };
  const res = await request('https://api.cloudflare.com/client/v4/accounts/'+account+'/ai/run/'+model, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(3500),
    headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' },
    body:JSON.stringify(body),
  });
  if (!res.ok) {
    const wait = Number(res.headers.get('retry-after'));
    if (res.status === 429) {
      // 3036 blocks the whole current UTC bucket. 3040 is transient.
      const data = await res.json().catch(() => null);
      const daily = Array.isArray(data?.errors) && data.errors.some(e => Number(e?.code) === 3036);
      return { state:'limited', seconds:daily ? 86400 :
        Number.isFinite(wait) && wait > 0 ? Math.min(86400, Math.ceil(wait)) : 300 };
    }
    await res.body?.cancel().catch(()=>{});
    return { state:'unavailable' };
  }
  return parseResult(await res.json(), input.kind);
}

function start() {
  const { CF_ACCOUNT_ID:account, CF_API_TOKEN:token } = process.env;
  if (!/^[a-f0-9]{32}$/i.test(account || '') || !token || /\s/.test(token) ||
      process.env.CF_WORKERS_FREE_CONFIRMED !== '1' || process.getuid() === 0) {
    throw Error('STAGE_AI_CONFIG');
  }
  const dir = fs.lstatSync(path.dirname(socketPath));
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o027)) throw Error('STAGE_AI_DIR');
  if (fs.existsSync(socketPath)) {
    const prev = fs.lstatSync(socketPath);
    if (!prev.isSocket() || prev.uid !== process.getuid()) throw Error('STAGE_AI_PATH');
    fs.unlinkSync(socketPath);
  }
  let active = 0;
  let minute = 0, attempts = 0;
  const server = http.createServer({ maxHeaderSize:1024, requestTimeout:5500 }, async (req,res) => {
    const answer = data => {
      res.setHeader('Content-Type','application/json');
      res.setHeader('Connection','close');
      res.end(JSON.stringify(data));
    };
    if (req.method === 'GET' && req.url === '/healthz') {
      return answer({ ready:true, version:vocabulary.version });
    }
    if (req.method !== 'POST' || req.url !== '/rank' || req.headers['content-type'] !== 'application/json' ||
        !/^\d{1,3}$/.test(req.headers['content-length'] || '') || Number(req.headers['content-length']) > 128) {
      return answer({ state:'rejected' });
    }
    if (minute !== Math.floor(Date.now()/60000)) { minute = Math.floor(Date.now()/60000); attempts = 0; }
    if (active >= 3 || attempts >= 60) return answer({ state:'limited', seconds:60 });
    ++active;
    try {
      let raw = '';
      for await (const part of req) raw += part;
      ++attempts;
      answer(await infer(JSON.parse(raw), account, token));
    } catch { answer({ state:'unavailable' }); }
    finally { --active; }
  });
  server.maxConnections = 8;
  server.setTimeout(6500, socket => socket.destroy());
  process.umask(0o077);
  server.listen(socketPath, () => fs.chmodSync(socketPath, 0o660));
}

if (require.main === module) start();
module.exports = { prompt, parseResult, infer };
