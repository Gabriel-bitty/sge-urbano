/**
 * CT04 — Geração em lote, origem simulada e resiliência à falha do gerador (RF05, RN04, RN05, RNF03, RNF17)
 * CT05 — Detecção de anomalias e severidade por valor-limite via cy.task (RF06, RF07, RN06, RN07, RN28)
 * CT06 — Determinismo e configurabilidade do módulo de regras via cy.task (RNF01, RNF12, RNF13)
 * CT07 — Atualização de alerta ativo sem duplicação (RF07, RN08, CA07.3)
 * CT08 — Filtros de alertas e identificação textual/visual da severidade (RF08, RNF09, TD-05)
 * CT24 — Transparência da simulação e origem das leituras (RNF17, RF05, RN05)
 */

const DEFAULT_PARAMS = {
  LIM_SUP: 10,
  LIM_INF: 10,
  TOL_ZERO: 0.5,
  FAIXA_BAIXA: 10,
  FAIXA_MEDIA: 20,
  FAIXA_ALTA: 50,
};

describe('Simulação, regras de anomalia, alertas e transparência (CT04–CT08, CT24)', () => {
  beforeEach(() => {
    cy.resetDatabase();
  });

  it('CT04: gera leituras em lote apenas para ativos com origem SIMULADO, cenário falha <= 0.5 kWh e resiliência a falha injetada', () => {
    cy.loginAs('gestor');

    // Deixa 1 equipamento Inativo (19 Ativos e 1 Inativo, conforme pré-condição do CT04)
    cy.request('PATCH', '/api/equipments/20', { status: 'Inativo' }).its('status').should('eq', 200);

    // 1. Cenário normal pela interface (com dblclick para garantir lote único — PR #24 e rótulo legível — PR #30)
    cy.visit('/#/simulacao');
    cy.get('[data-cy="cenario"]').select('normal');
    cy.get('[data-cy="gerar-leituras"]').dblclick();
    cy.get('[data-cy="tabela-leituras"] tbody tr').should('have.length', 19);
    cy.get('[data-cy="tabela-leituras"]').should('contain', 'Poste —');

    cy.request('/api/readings').then((res) => {
      expect(res.body.count).to.eq(19);
      res.body.readings.forEach((r) => {
        expect(r.origin).to.eq('SIMULADO');
        expect(r.unit).to.eq('kWh');
        expect(r.equipmentId).to.not.eq(20);
        expect(r.recordedAt).to.be.a('string');
      });
    });

    // 2. Cenário falha: consumo medido <= 0.5 kWh (CA05.3)
    cy.request('POST', '/api/simulations', { scenario: 'falha' }).then((res) => {
      expect(res.status).to.eq(201);
      expect(res.body.readingCount).to.eq(19);
      res.body.readings.forEach((r) => {
        expect(r.measuredConsumptionKwh).to.be.at.most(0.5);
        expect(r.origin).to.eq('SIMULADO');
        expect(r.anomalyType).to.eq('falha_total');
        expect(r.severity).to.eq('Alta');
      });
    });

    // 3. Injeção controlada de falha no gerador (RNF03, UC04-E2): rollback e dados preservados
    cy.request('/api/readings').its('body.count').then((countBefore) => {
      cy.request({
        method: 'POST',
        url: '/api/simulations',
        body: { scenario: 'pico', injectError: true },
        failOnStatusCode: false,
      }).its('status').should('eq', 500);

      cy.request('/api/readings').then((afterRes) => {
        expect(afterRes.status).to.eq(200);
        expect(afterRes.body.count).to.eq(countBefore);
      });
    });
  });

  it('CT05 e CT06 (via cy.task): valida todos os vetores de fronteira (E=100), determinismo e LIM_SUP=15%', () => {
    const vectors = [
      [109, false, null, null],
      [110, true, 'consumo_acima', 'Baixa'],
      [119, true, 'consumo_acima', 'Baixa'],
      [120, true, 'consumo_acima', 'Média'],
      [149, true, 'consumo_acima', 'Média'],
      [150, true, 'consumo_acima', 'Alta'],
      [91, false, null, null],
      [90, true, 'consumo_abaixo', 'Baixa'],
      [81, true, 'consumo_abaixo', 'Baixa'],
      [80, true, 'consumo_abaixo', 'Média'],
      [51, true, 'consumo_abaixo', 'Média'],
      [50, true, 'consumo_abaixo', 'Alta'],
      [0.5, true, 'falha_total', 'Alta'],
      [0.6, true, 'consumo_abaixo', 'Alta'],
    ];

    vectors.forEach(([measured, isAnomaly, anomalyType, severity]) => {
      cy.task('detectAnomaly', { measured, expected: 100, parameters: DEFAULT_PARAMS }).then((res) => {
        expect(res.isAnomaly).to.eq(isAnomaly);
        expect(res.anomalyType).to.eq(anomalyType);
        expect(res.severity).to.eq(severity);
      });
    });

    // CT06: configurabilidade (LIM_SUP = 15% -> 114 sem alerta, 115 com alerta)
    const customParams = { ...DEFAULT_PARAMS, LIM_SUP: 15 };
    cy.task('detectAnomaly', { measured: 114, expected: 100, parameters: customParams }).then((res) => {
      expect(res.isAnomaly).to.eq(false);
    });
    cy.task('detectAnomaly', { measured: 115, expected: 100, parameters: customParams }).then((res) => {
      expect(res.isAnomaly).to.eq(true);
      expect(res.anomalyType).to.eq('consumo_acima');
      expect(res.severity).to.eq('Baixa');
    });
  });

  it('CT07: atualiza alerta ativo existente sem duplicar ao processar nova leitura anômala do mesmo tipo', () => {
    cy.loginAs('gestor');

    // 1ª simulação de pico cria 20 alertas ativos
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
    cy.request('/api/alerts?equipmentId=1&status=Ativo').then((res1) => {
      expect(res1.body.count).to.eq(1);
      const firstId = res1.body.alerts[0].id;
      expect(res1.body.alerts[0].occurrenceCount).to.eq(1);

      // 2ª simulação de pico atualiza o mesmo alerta sem criar duplicata (RN08, CA07.3)
      cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
      cy.request('/api/alerts?equipmentId=1&status=Ativo').then((res2) => {
        expect(res2.body.count).to.eq(1);
        expect(res2.body.alerts[0].id).to.eq(firstId);
        expect(res2.body.alerts[0].occurrenceCount).to.eq(2);
      });
    });
  });

  it('CT08: aplica filtros individuais/combinados de alertas, exibe estado vazio e indica severidade por cor e texto', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);

    cy.visit('/#/alertas');
    cy.get('[data-cy="total-alertas"]').should('contain', '20 alerta(s)');

    // Severidade indicada simultaneamente por texto e classe visual de cor (RNF09)
    cy.get('[data-cy="tabela-alertas"] tbody tr').first().within(() => {
      cy.get('.badge-alta').should('be.visible').and('have.text', 'Alta');
    });

    // Filtro por Região 1 (10 alertas)
    cy.get('[data-cy="filtro-regiao"]').select('1');
    cy.get('[data-cy="total-alertas"]').should('contain', '10 alerta(s)');

    // Filtro combinado: Região 1 + Prédio municipal (2 alertas)
    cy.get('[data-cy="filtro-tipo"]').select('predio_municipal');
    cy.get('[data-cy="total-alertas"]').should('contain', '2 alerta(s)');

    // Filtro por situação Ativo
    cy.get('[data-cy="filtro-situacao"]').select('Ativo');
    cy.get('[data-cy="total-alertas"]').should('contain', '2 alerta(s)');

    // Combinação sem correspondência (severidade Baixa -> "Nenhum alerta encontrado.") (CA08.2, TD-05)
    cy.get('[data-cy="filtro-severidade"]').select('Baixa');
    cy.get('[data-cy="estado-vazio"]').should('be.visible').and('contain', 'Nenhum alerta encontrado.');
  });

  it('CT24: exibe aviso permanente de dados simulados em todas as telas e grava origem SIMULADO nas leituras', () => {
    cy.loginAs('gestor');

    const screens = [
      ['/#/dashboard', 'Dashboard'],
      ['/#/simulacao', 'Simulação de consumo'],
      ['/#/relatorios', 'Relatórios de consumo'],
      ['/#/alertas', 'Alertas'],
    ];
    screens.forEach(([route, heading]) => {
      cy.visit(route);
      cy.contains('#conteudo h1', heading).should('be.visible');
      cy.get('[data-cy="aviso-simulado"]')
        .should('be.visible')
        .and('contain', 'Os dados de consumo apresentados pelo sistema são simulados.');
    });

    // Gera lote pela UI e confere origem SIMULADO na tabela e na API
    cy.visit('/#/simulacao');
    cy.contains('#conteudo h1', 'Simulação de consumo').should('be.visible');
    cy.get('[data-cy="cenario"]').select('normal');
    cy.get('[data-cy="gerar-leituras"]').click();
    cy.get('[data-cy="tabela-leituras"]').should('contain', 'SIMULADO');

    cy.request('/api/readings').then((res) => {
      expect(res.body.count).to.eq(20);
      res.body.readings.forEach((r) => expect(r.origin).to.eq('SIMULADO'));
    });
  });
});
