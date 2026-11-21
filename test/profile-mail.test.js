import test from 'node:test';
import assert from 'node:assert/strict';
import { profileLinks } from '../server/research/links.js';
import { publicUrl } from '../server/research/public-web.js';
process.env.DB_PATH=':memory:';
test('public research normalizes pasted links and resolves LinkedIn outbound links',()=>{
  assert.equal(publicUrl('linkedin.com/in/example').href,'https://linkedin.com/in/example');
  const links=profileLinks('https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Fexample.org%2Fblog https://github.com/demo/repo https://github.com/demo https://127.0.0.1/a');
  assert.deepEqual(links,[{kind:'github',url:'https://github.com/demo'},{kind:'website',url:'https://example.org/blog'}]);
  assert.equal(publicUrl('http://[::ffff:7f00:1]'),null);
});
test('mail authorization validates both permissions and mailbox before storing credentials',async t=>{
  Object.assign(process.env,{GMAIL_CLIENT_ID:'test',GMAIL_CLIENT_SECRET:'test',GMAIL_REDIRECT_URI:'http://localhost/api/gmail/callback',GMAIL_TOKEN_SECRET:'test-secret'});
  const {authorizationUrl,finishAuthorization,connectionStatus}=await import('../server/outreach/gmail.js');
  const attempt=()=>new URL(authorizationUrl()).searchParams;
  let grants='';
  t.mock.method(globalThis,'fetch',async url=>Response.json(String(url).endsWith('/profile')?{emailAddress:'demo@example.org'}:{access_token:'temporary',refresh_token:'offline',scope:grants,expires_in:3600}));
  await assert.rejects(finishAuthorization('code',attempt().get('state')),/permissions/);
  assert.equal(connectionStatus().connected,false);
  const auth=attempt();grants=auth.get('scope');
  await finishAuthorization('code',auth.get('state'));
  assert.equal(connectionStatus().account,'demo@example.org');
  await assert.rejects(finishAuthorization('code',auth.get('state')),/expired/);
});


test('profile text builds a cited knowledge base without fetching LinkedIn, and is cached', async t => {
  process.env.OPENROUTER_API_KEY='fixture';
  const { saveConfig } = await import('../server/core/config.js');
  const { startResearch, researchState, getKnowledge } = await import('../server/research/index.js');
  saveConfig({candidate:{ name:'', linkedinUrl:'', profileText:'I built a TypeScript tool for analyzing datasets.' }});
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++;
    assert.equal(url,'https://openrouter.ai/api/v1/chat/completions');
    const input=JSON.parse(JSON.parse(options.body).messages[1].content[0].text);
    assert.equal(input.sources[0].kind,'imported');
    return Response.json({choices:[{message:{content:JSON.stringify({
      headline:'Developer', summary:'Built a TypeScript tool for analyzing datasets.', summarySources:[0],
      strengths:[], foundOnline:[], projects:[], experience:[], education:[], skills:[{name:'TypeScript',sources:[0,23]}],
    })}}]});
  });
  const done = async () => { while (researchState()?.running) await new Promise(r=>setTimeout(r,5)); };
  startResearch(); await done();
  const knowledge=getKnowledge();
  assert.equal(knowledge.sources[0].kind,'imported');
  assert.deepEqual(knowledge.brief.skills[0].sources,['#imported-profile']);
  assert.equal(researchState().steps.find(s=>s.id==='search').state,'skipped');
  startResearch(); await done();
  assert.equal(calls,1);
});
