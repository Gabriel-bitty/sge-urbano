/**
 * CT15 — Dashboard: consistência, filtros, estado vazio e desempenho <= 3s (RF14, RNF11)
 * CT16 — Relatório de consumo, agregação, granularidade, CSV e período inválido (RF16)
 * CT18 — Permissão e validação do motivo para bloquear equipamento (9 vs 10 chars) (RF17, RN16, TD-06)
 * CT19 — Efeitos do bloqueio e desbloqueio de equipamento; preservação de OS e auditoria (RF17, RN16, RN17, RNF16)
 * CT20 — Bloqueio e desbloqueio de região com cascata para equipamentos (RF17, RN16, RN17, RN27, RNF16)
 * CT21 — Mapa de ocorrências e informações do marcador por perfil (RF15, RN29, RNF07)
 */

describe('Dashboard, relatórios, bloqueios e mapa (CT15, CT16, CT18–CT21)', () => {
  beforeEach(() => {
    cy.resetDatabase();
  });

  it('CT15: valida estado vazio do dashboard, consistência cards x tabelas, filtro por região e tempo de carga <= 3s', () => {
    cy.loginAs('gestor');

    // 1. Estado vazio sem leituras (CA14.3)
    cy.visit('/#/dashboard');
    cy.get('[data-cy="estado-vazio"]').should('be.visible').and('contain', 'Simulação');

    // 2. Gera leituras (pico) e abre uma OS para popular todos os indicadores
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
    cy.request('/api/alerts?status=Ativo').then((aRes) => {
      cy.request('POST', '/api/work-orders', {
        origin: 'alerta',
        alertId: aRes.body.alerts[0].id,
      }).its('status').should('eq', 201);
    });

    // 3. Recarrega dashboard e mede tempo de carga <= 3000 ms (RNF11)
    cy.then(() => {
      const started = Date.now();
      cy.reload();
      cy.get('[data-cy="card-equipamentos"]').should('contain', '20');
      cy.get('[data-cy="card-alertas"]').should('contain', '20').and('contain', 'Alta: 20');
      cy.get('[data-cy="card-os"]').should('contain', '1');
      cy.get('[data-cy="card-consumo"]').should('contain', '6.270 kWh');
      cy.get('[data-cy="tabela-alertas-recentes"] tbody tr').should('have.length', 10);
      cy.get('[data-cy="tabela-os-pendentes"] tbody tr').should('have.length', 1);
      cy.get('[data-cy="tempo-carga"]').invoke('text').then((text) => {
        const match = text.match(/(\d+)\s*ms/);
        expect(match).to.not.be.null;
        expect(Number(match[1])).to.be.lessThan(3000);
        expect(Date.now() - started).to.be.lessThan(3000);
      });
    });

    // 4. Filtra por Região 1 e verifica restrição de cards e tabelas (CA14.2)
    cy.get('[data-cy="filtro-regiao"]').select('1');
    cy.get('[data-cy="aplicar-filtros"]').click();
    cy.get('[data-cy="card-equipamentos"]').should('contain', '10');
    cy.get('[data-cy="card-alertas"]').should('contain', '10');
    cy.get('[data-cy="card-consumo"]').should('contain', '2.835 kWh');
  });

  it('CT16: emite relatório por região/tipo, granularidade diária/mensal, valida equivalência CSV e recusa período invertido', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);

    const today = new Date().toISOString().slice(0, 10);
    const firstDay = `${today.slice(0, 8)}01`;

    // 1. Relatório por região (diária) pela UI
    cy.visit('/#/relatorios');
    cy.get('[data-cy="data-inicial"]').clear().type(firstDay);
    cy.get('[data-cy="data-final"]').clear().type(today);
    cy.get('[data-cy="agrupar"]').select('region');
    cy.get('[data-cy="granularidade"]').select('day');
    cy.get('[data-cy="gerar-relatorio"]').click();

    cy.get('[data-cy="tabela-relatorio"] tbody tr').should('have.length', 2);
    cy.get('[data-cy="totais"]').should('contain', '20').and('contain', '6.270 kWh');

    // 2. Confere equivalência semântica tela x CSV usando o próprio link de exportação da UI (CA16.3, PR #27)
    cy.get('[data-cy="exportar-csv"]')
      .should('have.attr', 'href')
      .and('include', 'groupBy=region')
      .and('include', 'granularity=day')
      .then((href) => {
        cy.request(href).then((csvRes) => {
          expect(csvRes.status).to.eq(200);
          expect(csvRes.headers['content-type']).to.include('text/csv');
          expect(csvRes.body).to.include('region,TOTAL,TOTAL,,20,6270,4180');
        });
      });

    // 3. Relatório agrupado por tipo de equipamento com granularidade mensal
    cy.get('[data-cy="agrupar"]').select('equipmentType');
    cy.get('[data-cy="granularidade"]').select('month');
    cy.get('[data-cy="gerar-relatorio"]').click();
    cy.get('[data-cy="tabela-relatorio"]').should('contain', 'Poste').and('contain', 'Prédio municipal');
    cy.get('[data-cy="totais"]').should('contain', '6.270 kWh');

    // 4. Data final anterior à inicial -> recusada (CA16.2, UC14-E1)
    cy.get('[data-cy="data-inicial"]').clear().type('2026-11-20');
    cy.get('[data-cy="data-final"]').clear().type('2026-11-01');
    cy.get('[data-cy="gerar-relatorio"]').click();
    cy.get('[data-cy="erro-to"]').should('be.visible').and('contain', 'anterior à inicial');
  });

  it('CT18: valida permissão de bloqueio, valor-limite do motivo (9 vs 10 chars) e recusa objeto Inativo/já Bloqueado', () => {
    // 1. Visitante sem login -> 401 (CA17.4)
    cy.request({
      method: 'POST',
      url: '/api/equipments/1/block',
      body: { reason: '1234567890' },
      failOnStatusCode: false,
    }).its('status').should('eq', 401);

    // 2. Técnico -> 403 (CA17.4)
    cy.loginAs('tecnico1');
    cy.request({
      method: 'POST',
      url: '/api/equipments/1/block',
      body: { reason: '1234567890' },
      failOnStatusCode: false,
    }).its('status').should('eq', 403);

    // 3. Gestor: motivo com 9 caracteres recusado, 10 caracteres aceito pela UI (CA17.2, CA17.1)
    cy.loginAs('gestor');
    cy.visit('/#/equipamentos');
    cy.get('[data-cy="tabela-equipamentos"] tbody tr[data-id="1"] [data-cy="bloquear"]').click();
    cy.get('[data-cy="motivo-input"]').type('123456789');
    cy.get('[data-cy="confirmar"]').click();
    cy.get('[data-cy="erro-reason"]').should('be.visible').and('contain', '10 caracteres');

    cy.get('[data-cy="motivo-input"]').clear().type('1234567890');
    cy.get('[data-cy="confirmar"]').click();
    cy.get('[data-cy="mensagens"]').should('contain', 'bloqueado');
    cy.get('[data-cy="tabela-equipamentos"] tbody tr[data-id="1"] [data-cy="status"]').should('have.text', 'Bloqueado');

    // 4. Tentar bloquear objeto já Bloqueado -> 400 (CA17.3)
    cy.request({
      method: 'POST',
      url: '/api/equipments/1/block',
      body: { reason: '1234567890' },
      failOnStatusCode: false,
    }).its('status').should('eq', 400);

    // 5. Tentar bloquear objeto Inativo -> 400 (CA17.10)
    cy.request('PATCH', '/api/equipments/20', { status: 'Inativo' }).its('status').should('eq', 200);
    cy.request({
      method: 'POST',
      url: '/api/equipments/20/block',
      body: { reason: '1234567890' },
      failOnStatusCode: false,
    }).its('status').should('eq', 400);
  });

  it('CT19: bloqueia e desbloqueia equipamento preservando OS em atendimento, suspendendo/reativando alertas e auditando', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);

    cy.request('/api/alerts?equipmentId=1&status=Ativo').then((aRes) => {
      const alertId = aRes.body.alerts[0].id;
      cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId }).then((osRes) => {
        const osId = osRes.body.id;
        cy.request('POST', `/api/work-orders/${osId}/assign`, { technicianId: 2 });
        cy.loginAs('tecnico1');
        cy.request('POST', `/api/work-orders/${osId}/start`);

        // Gestor bloqueia equipamento 1
        cy.loginAs('gestor');
        cy.request('POST', '/api/equipments/1/block', { reason: '1234567890' }).its('body.status').should('eq', 'Bloqueado');

        // Alerta suspenso (CA17.7), nenhuma nova leitura para o equipamento (CA17.6), OS preservada (CA17.9)
        cy.request('/api/alerts?equipmentId=1&status=Suspenso').its('body.count').should('eq', 1);
        cy.request('POST', '/api/simulations', { scenario: 'normal' }).its('body.readingCount').should('eq', 19);
        cy.request(`/api/work-orders/${osId}`).its('body.status').should('eq', 'Em atendimento');

        // Desbloqueio pela UI sem exigir motivo (CA17.5, CA17.12, CA17.13)
        cy.visit('/#/equipamentos');
        cy.get('[data-cy="tabela-equipamentos"] tbody tr[data-id="1"] [data-cy="desbloquear"]').click();
        cy.get('[data-cy="dialogo"] [data-cy="motivo-input"]').should('not.exist');
        cy.get('[data-cy="dialogo"] [data-cy="confirmar"]').click();
        cy.get('[data-cy="tabela-equipamentos"] tbody tr[data-id="1"] [data-cy="status"]').should('have.text', 'Ativo');

        // Alerta volta a Ativo e eventos constam em auditoria (RNF16)
        cy.request('/api/alerts?equipmentId=1&status=Ativo').its('body.count').should('eq', 1);
        cy.request('/api/audit-logs?action=equipment.blocked').its('body.length').should('be.greaterThan', 0);
        cy.request('/api/audit-logs?action=equipment.unblocked').its('body.length').should('be.greaterThan', 0);
      });
    });
  });

  it('CT20: bloqueia e desbloqueia região em cascata suspendendo leituras/alertas dos equipamentos e auditando', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);

    // Bloqueia Região 1 pela UI (CA17.11)
    cy.visit('/#/regioes');
    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="bloquear"]').click();
    cy.get('[data-cy="motivo-input"]').type('1234567890');
    cy.get('[data-cy="confirmar"]').click();
    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="status"]').should('have.text', 'Bloqueado');

    // Todos os 10 equipamentos da Região 1 ficam Bloqueados e não geram leituras (CA17.8)
    cy.request('/api/equipments').then((res) => {
      const reg1 = res.body.filter((e) => e.regionId === 1);
      expect(reg1).to.have.length(10);
      reg1.forEach((e) => expect(e.status).to.eq('Bloqueado'));
    });
    cy.request('POST', '/api/simulations', { scenario: 'normal' }).its('body.readingCount').should('eq', 10);

    // Desbloqueia Região 1 pela UI sem motivo (CA17.13)
    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="desbloquear"]').click();
    cy.get('[data-cy="dialogo"] [data-cy="motivo-input"]').should('not.exist');
    cy.get('[data-cy="dialogo"] [data-cy="confirmar"]').click();
    cy.get('[data-cy="tabela-regioes"] tbody tr[data-id="1"] [data-cy="status"]').should('have.text', 'Ativo');

    cy.request('/api/equipments').then((res) => {
      const reg1 = res.body.filter((e) => e.regionId === 1);
      reg1.forEach((e) => expect(e.status).to.eq('Ativo'));
    });
    cy.request('/api/audit-logs?action=region.blocked').its('body.length').should('be.greaterThan', 0);
    cy.request('/api/audit-logs?action=region.unblocked').its('body.length').should('be.greaterThan', 0);
  });

  it('CT21: exibe marcadores no mapa com coordenadas corretas (com/sem equipamento) e filtra visão do Técnico', () => {
    // Ocorrência 1: sem equipamento vinculado -> coordenada fixa da Região 1
    cy.request('POST', '/api/occurrences', {
      citizenName: 'Cidadão Mapa 1',
      citizenEmail: 'mapa1@teste.local',
      citizenPhone: '71911112222',
      type: 'poste apagado',
      description: 'Poste apagado sem equipamento informado',
      regionId: 1,
      addressReference: 'Praça Municipal',
    });

    // Ocorrência 2: com equipamento vinculado (id 9 na Região 2)
    cy.request('POST', '/api/occurrences', {
      citizenName: 'Cidadão Mapa 2',
      citizenEmail: 'mapa2@teste.local',
      citizenCpfSimulated: '12345678901',
      type: 'oscilação de energia',
      description: 'Oscilação no poste 9',
      regionId: 2,
      equipmentId: 9,
      addressReference: 'Avenida Oceânica',
    }).then((occ2Res) => {
      cy.loginAs('gestor');
      cy.request('POST', '/api/work-orders', {
        origin: 'cidadao',
        occurrenceId: occ2Res.body.id,
      }).then((osRes) => {
        cy.request('POST', `/api/work-orders/${osRes.body.id}/assign`, { technicianId: 2 });
      });

      // 1. Gestor vê ambas as ocorrências na tabela/mapa, sem dados pessoais
      cy.request('/api/map').then((mapRes) => {
        expect(mapRes.body.markers).to.have.length(2);
        const withoutEquip = mapRes.body.markers.find((m) => m.equipmentId === null);
        const withEquip = mapRes.body.markers.find((m) => m.equipmentId === 9);
        expect(withoutEquip.latitude).to.eq(-12.9714);
        expect(withEquip.latitude).to.eq(-13);
      });

      cy.visit('/#/mapa');
      cy.get('[data-cy="tabela-marcadores"] tbody tr').should('have.length', 2);
      cy.get('[data-cy="tabela-marcadores"]').should('contain', 'poste apagado').and('contain', 'Equipamento #9');
      cy.contains('Cidadão Mapa 1').should('not.exist');

      // 2. Técnico 1 vê apenas a OS atribuída a ele (CA15.3)
      cy.loginAs('tecnico1');
      cy.reload();
      cy.get('[data-cy="tabela-marcadores"] tbody tr').should('have.length', 1);
      cy.get('[data-cy="tabela-marcadores"]').should('contain', 'Equipamento #9');
    });
  });
});
