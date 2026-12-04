/**
 * CT01 — Autenticação, controle de acesso e armazenamento de senha (RF01, RF02, RN01, RNF04–RNF06)
 * CT02 — Inativação de região e inativação em cascata dos equipamentos (RF03, RN04, RN20)
 * CT03 — Validação do consumo esperado e de entrada de texto SQLi (RF04, RN02, RN03, RNF09, RNF19)
 * CT26 — Reset/seed funcional exclusivamente em ambiente de teste (RNF20)
 */

describe('Autenticação, cadastros e segurança de ambiente (CT01, CT02, CT03, CT26)', () => {
  beforeEach(() => {
    cy.resetDatabase();
  });

  it('CT01: autentica Gestor e Técnico, bloqueia acesso indevido entre perfis e encerra sessão no logout', () => {
    // 1. Login como Gestor pela interface
    cy.loginUi('gestor.teste', 'TesteSGE!2026');
    cy.get('[data-cy="perfil"]').should('contain', 'Perfil: Gestor');
    cy.get('[data-cy="menu"]').should('contain', 'Regiões').and('contain', 'Equipamentos');

    // 2. Logout e confirmação de que rota protegida exige novo login (CA01.3)
    cy.get('[data-cy="sair"]').click();
    cy.url().should('include', '#/');
    cy.visit('/#/equipamentos');
    cy.url().should('include', '#/login');

    // 3. Visitante sem autenticação tenta acessar API protegida -> 401 (CA02.2)
    cy.request({
      method: 'GET',
      url: '/api/equipments',
      failOnStatusCode: false,
    }).then((res) => {
      expect(res.status).to.eq(401);
      expect(res.body.error).to.eq('AUTHENTICATION_REQUIRED');
    });

    // 4. Login com senha inválida -> mensagem genérica sem criar sessão (CA01.2)
    cy.loginUi('gestor.teste', 'SenhaInvalida!999');
    cy.contains('Usuário ou senha inválidos.').should('be.visible');
    cy.request({
      method: 'GET',
      url: '/api/auth/session',
      failOnStatusCode: false,
    }).its('status').should('eq', 401);

    // 5. Login como Técnico e tentativa de acessar cadastro de equipamentos pela UI e pela API (CA02.1)
    cy.loginUi('tecnico1.teste', 'TesteSGE!2026');
    cy.get('[data-cy="perfil"]').should('contain', 'Perfil: Técnico');
    cy.get('[data-cy="menu"]').should('not.contain', 'Equipamentos');

    cy.visit('/#/equipamentos');
    cy.contains('h1', 'Acesso negado').should('be.visible');

    cy.request({
      method: 'POST',
      url: '/api/equipments',
      body: {
        regionId: 1,
        type: 'poste',
        location: 'Poste Indevido',
        expectedConsumptionKwh: 100,
        latitude: -12.97,
        longitude: -38.5,
      },
      failOnStatusCode: false,
    }).then((res) => {
      expect(res.status).to.eq(403);
      expect(res.body.error).to.eq('FORBIDDEN');
    });

    // 6. Confirmar registro de auditoria das tentativas negadas (RNF05, RNF16)
    cy.loginAs('gestor');
    cy.request('/api/audit-logs?action=auth.access.denied').then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body.length).to.be.greaterThan(0);
    });
  });

  it('CT02: inativa região e propaga inativação em cascata para equipamentos preservando histórico', () => {
    cy.loginAs('gestor');

    // Gera leitura histórica antes da inativação
    cy.request('POST', '/api/simulations', { scenario: 'normal' }).then((res) => {
      expect(res.status).to.eq(201);
      expect(res.body.readingCount).to.eq(20);
    });

    // Inativa Região 1 pela interface (UC02-E2, RN20, CA03.3)
    cy.visit('/#/regioes');
    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="inativar"]').click();
    cy.get('[data-cy="dialogo"]').should('be.visible').and('contain', 'inativados');
    cy.get('[data-cy="dialogo"] [data-cy="confirmar"]').click();

    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="status"]').should('have.text', 'Inativo');

    // Confirma que todos os 10 equipamentos vinculados à Região 1 passaram a Inativo
    cy.request('/api/equipments').then((res) => {
      const reg1 = res.body.filter((e) => e.regionId === 1);
      expect(reg1).to.have.length(10);
      reg1.forEach((e) => expect(e.status).to.eq('Inativo'));
    });

    // Novo lote gera leituras apenas para os 10 equipamentos ativos da Região 2 (RN04, CA03.2)
    cy.request('POST', '/api/simulations', { scenario: 'normal' }).then((res) => {
      expect(res.status).to.eq(201);
      expect(res.body.readingCount).to.eq(10);
    });

    // Leituras históricas da Região 1 permanecem preservadas e ação foi auditada (RN20)
    cy.request('/api/readings?regionId=1').then((res) => {
      expect(res.body.count).to.eq(10);
    });
    cy.request('/api/audit-logs?action=region.inactivated').then((res) => {
      expect(res.body.length).to.be.greaterThan(0);
      expect(res.body[0].targetId).to.eq('1');
    });
  });

  it('CT03: valida consumo esperado (<=0 recusado, 1 kWh aceito) e neutraliza payload de SQL injection', () => {
    cy.loginAs('gestor');
    cy.visit('/#/equipamentos');

    const sqlPayload = "' OR '1'='1' --";

    cy.get('[data-cy="novo-equipamento"]').click();
    cy.get('[data-cy="form-equipamento"] select[name="regionId"]').select('1');
    cy.get('[data-cy="form-equipamento"] select[name="type"]').select('poste');
    cy.get('[data-cy="form-equipamento"] input[name="location"]').type('Poste Fronteira CT03');

    // 1. Consumo esperado = -1 kWh -> recusado com indicação de campo e motivo (RNF09, CA04.2)
    cy.get('[data-cy="consumo-input"]').clear().type('-1');
    cy.get('[data-cy="salvar"]').click();
    cy.get('[data-cy="erro-expectedConsumptionKwh"]')
      .should('be.visible')
      .and('contain', 'maior que zero');

    // 2. Consumo esperado = 0 kWh -> recusado
    cy.get('[data-cy="consumo-input"]').clear().type('0');
    cy.get('[data-cy="salvar"]').click();
    cy.get('[data-cy="erro-expectedConsumptionKwh"]')
      .should('be.visible')
      .and('contain', 'maior que zero');

    // 3. Consumo esperado = 1 kWh + payload SQLi na localização -> aceito como texto puro (RNF19)
    cy.get('[data-cy="form-equipamento"] input[name="location"]').clear().type(sqlPayload);
    cy.get('[data-cy="consumo-input"]').clear().type('1');
    cy.get('[data-cy="salvar"]').click();

    cy.get('[data-cy="tabela-equipamentos"]').should('contain', sqlPayload);

    // Integridade do banco preservada (21 equipamentos: 20 seed + 1 criado)
    cy.request('/api/equipments').then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body).to.have.length(21);
      const saved = res.body.find((e) => e.location === sqlPayload);
      expect(saved).to.exist;
      expect(saved.expectedConsumptionKwh).to.eq(1);
    });
  });

  it('CT26: confirma que o reset/seed em NODE_ENV=test restaura a massa de referência (2 regiões, 20 equipamentos)', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/regions', {
      name: 'Região Temporária CT26',
      latitude: -12.95,
      longitude: -38.48,
    }).its('status').should('eq', 201);

    // Recria seed pelo endpoint de teste
    cy.request('POST', '/api/test/reset', {}).then((res) => {
      expect(res.status).to.eq(200);
      expect(res.body).to.deep.include({
        regions: 2,
        equipments: 20,
        poles: 15,
        municipalBuildings: 5,
      });
    });

    // Confirma que a região temporária foi removida e apenas a massa fixa permanece
    cy.loginAs('gestor');
    cy.request('/api/regions').then((res) => {
      expect(res.body).to.have.length(2);
    });
  });
});
