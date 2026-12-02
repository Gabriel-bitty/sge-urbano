const assert = require('node:assert/strict');
const { after, before, describe, test } = require('node:test');
const createApp = require('../backend/src/app');

// Ajuste estas constantes caso app.js ou seed.js utilizem valores diferentes
const API_PREFIX = '/api';
const MANAGER_CREDENTIALS = {
  username: 'gestor',
  password: 'Password@123',
};

let server;
let baseUrl;

function extractSessionCookie(response) {
  const rawSetCookie = response.headers.get('set-cookie');
  if (!rawSetCookie) return null;
  return rawSetCookie.split(';')[0];
}

before(async () => {
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

describe('CT01 - Autenticação, Sessão e Controle de Acesso (RF01 / RNF01)', () => {
  test('deve rejeitar login com credenciais inválidas (401) e payload malformado (400)', async () => {
    const badPayload = await fetch(`${baseUrl}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: '' }),
    });
    assert.equal(badPayload.status, 400);

    const wrongPass = await fetch(`${baseUrl}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: MANAGER_CREDENTIALS.username, password: 'senha_errada_123' }),
    });
    assert.equal(wrongPass.status, 401);
  });

  test('deve bloquear acesso a rotas protegidas sem autenticação (401)', async () => {
    const unauthReadings = await fetch(`${baseUrl}${API_PREFIX}/readings`);
    assert.equal(unauthReadings.status, 401);

    const unauthSession = await fetch(`${baseUrl}${API_PREFIX}/auth/session`);
    assert.equal(unauthSession.status, 401);
  });

  test('deve autenticar Gestor, manter sessão via cookie e encerrar no logout', async () => {
    const loginRes = await fetch(`${baseUrl}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(MANAGER_CREDENTIALS),
    });
    assert.equal(loginRes.status, 200);

    const loginData = await loginRes.json();
    assert.equal(loginData.user.role, 'Gestor');

    const cookie = extractSessionCookie(loginRes);
    assert.ok(cookie, 'Deve retornar cookie de sessão');

    // Valida sessão ativa
    const sessionRes = await fetch(`${baseUrl}${API_PREFIX}/auth/session`, {
      headers: { Cookie: cookie },
    });
    assert.equal(sessionRes.status, 200);

    // Realiza logout
    const logoutRes = await fetch(`${baseUrl}${API_PREFIX}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    assert.equal(logoutRes.status, 204);

    // Confirma que a sessão foi destruída
    const postLogoutRes = await fetch(`${baseUrl}${API_PREFIX}/auth/session`, {
      headers: { Cookie: cookie },
    });
    assert.equal(postLogoutRes.status, 401);
  });
});

describe('CT14 - Registro Público de Ocorrência e Consulta Protegida por Protocolo (RF12 / RF13 / RN22)', () => {
  let generatedProtocol;
  const citizenPayload = {
    citizenName: 'Carlos Eduardo Silva',
    citizenEmail: 'carlos.silva@exemplo.com.br',
    citizenPhone: '71999998888',
    citizenCpfSimulated: '12345678901',
    type: 'poste apagado',
    description: 'Poste em frente à Praça Municipal está completamente apagado à noite.',
    regionId: 1,
    equipmentId: 1,
    addressReference: 'Praça Municipal, próximo ao ponto de ônibus',
  };

  test('deve registrar ocorrência pública e retornar protocolo no formato PROTOCOLO-AAAAMMDD-XXXX', async () => {
    const createRes = await fetch(`${baseUrl}${API_PREFIX}/occurrences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(citizenPayload),
    });

    assert.equal(createRes.status, 201);
    const created = await createRes.json();

    assert.match(created.protocol, /^PROTOCOLO-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(created.status, 'Aberta');
    assert.equal(created.type, citizenPayload.type);

    generatedProtocol = created.protocol;
  });

  test('deve expor apenas status e tipo na consulta pública por protocolo (sem vazar dados pessoais do cidadão)', async () => {
    assert.ok(generatedProtocol, 'Protocolo deve ter sido gerado no teste anterior');

    const publicRes = await fetch(`${baseUrl}${API_PREFIX}/occurrences/${generatedProtocol}`);
    assert.equal(publicRes.status, 200);

    const publicData = await publicRes.json();
    assert.deepEqual(Object.keys(publicData).sort(), ['status', 'type']);
    assert.equal(publicData.status, 'Aberta');
    assert.equal(publicData.type, citizenPayload.type);
    assert.equal(publicData.citizenName, undefined);
    assert.equal(publicData.citizenCpfSimulated, undefined);
  });

  test('deve retornar 400 para protocolo malformado e 404 para protocolo inexistente', async () => {
    const invalidRes = await fetch(`${baseUrl}${API_PREFIX}/occurrences/PROTO-INVALIDO`);
    assert.equal(invalidRes.status, 400);

    const notFoundRes = await fetch(`${baseUrl}${API_PREFIX}/occurrences/PROTOCOLO-20261118-ZZZZ`);
    assert.equal(notFoundRes.status, 404);
  });
});

describe('CT18 - Bloqueio e Desbloqueio em Cascata com Preservação Histórica (RF17 / RN16 / RN17)', () => {
  let managerCookie;

  before(async () => {
    const loginRes = await fetch(`${baseUrl}${API_PREFIX}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(MANAGER_CREDENTIALS),
    });
    assert.equal(loginRes.status, 200);
    managerCookie = extractSessionCookie(loginRes);
  });

  test('deve exigir motivo com pelo menos 10 caracteres ao bloquear região', async () => {
    const res = await fetch(`${baseUrl}${API_PREFIX}/regions/1/block`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: managerCookie,
      },
      body: JSON.stringify({ reason: 'Curto' }),
    });
    assert.equal(res.status, 400);
  });

  test('deve bloquear região e seus equipamentos em cascata, e restaurar ao desbloquear', async () => {
    const blockReason = 'Manutenção preventiva programada na rede elétrica do Centro Histórico.';

    // 1. Bloqueia a região 1 (Centro Histórico)
    const blockRes = await fetch(`${baseUrl}${API_PREFIX}/regions/1/block`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: managerCookie,
      },
      body: JSON.stringify({ reason: blockReason }),
    });
    assert.equal(blockRes.status, 200);

    const blockedRegion = await blockRes.json();
    assert.equal(blockedRegion.status, 'Bloqueado');
    assert.equal(blockedRegion.previousStatus, 'Ativo');
    assert.equal(blockedRegion.blockReason, blockReason);

    // 2. Verifica se equipamento da região 1 foi bloqueado em cascata
    const eqRes = await fetch(`${baseUrl}${API_PREFIX}/equipments`, {
      headers: { Cookie: managerCookie },
    });
    assert.equal(eqRes.status, 200);
    const equipments = await eqRes.json();
    const eqList = Array.isArray(equipments) ? equipments : equipments.equipments;
    const eqRegion1 = eqList.find((e) => e.id === 1);
    assert.equal(eqRegion1.status, 'Bloqueado');

    // 3. Desbloqueia a região 1 e valida restauração do estado anterior
    const unblockRes = await fetch(`${baseUrl}${API_PREFIX}/regions/1/unblock`, {
      method: 'POST',
      headers: { Cookie: managerCookie },
    });
    assert.equal(unblockRes.status, 200);

    const unblockedRegion = await unblockRes.json();
    assert.equal(unblockedRegion.status, 'Ativo');
    assert.equal(unblockedRegion.previousStatus, null);
    assert.equal(unblockedRegion.blockReason, null);
  });
});