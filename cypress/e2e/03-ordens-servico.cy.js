/**
 * CT09 — Abertura de OS por alerta, ocorrência e registro manual (RF09, RN09, RN19, TD-03)
 * CT10 — Atribuição/reatribuição de OS e autorização/privacidade por perfil (RF02, RF10, RN11, RN15, RN21, RNF07, TD-04)
 * CT11 — Atendimento e encerramento de OS com solução (RF11, RN10, RN12, RN18, RNF16)
 * CT12 — Cancelamento de OS e preservação do alerta vinculado (RF18, RN10, RN21, RN25, RNF16)
 */

describe('Ciclo de vida das Ordens de Serviço (CT09–CT12)', () => {
  beforeEach(() => {
    cy.resetDatabase();
  });

  it('CT09: abre OS por alerta, ocorrência cidadã e manual; recusa duplicidade para o mesmo alerta e abertura sem local', () => {
    // Cria ocorrência cidadã (público)
    cy.request('POST', '/api/occurrences', {
      citizenName: 'Cidadão CT09',
      citizenEmail: 'ct09@teste.local',
      citizenPhone: '71999990009',
      type: 'poste apagado',
      description: 'Poste apagado na esquina',
      regionId: 1,
      addressReference: 'Rua Chile, 100',
    }).then((occRes) => {
      const occurrenceId = occRes.body.id;

      cy.loginAs('gestor');
      cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
      cy.request('/api/alerts?status=Ativo').then((alertRes) => {
        const alertId = alertRes.body.alerts[0].id;

        // 1. Abertura por alerta ativo (O1)
        cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId }).then((os1) => {
          expect(os1.status).to.eq(201);
          expect(os1.body.status).to.eq('Aberta');
          expect(os1.body.origin).to.eq('alerta');
          expect(os1.body.code).to.match(/^OS-\d{4}-\d{6}$/);
        });

        // 2. Abertura por ocorrência cidadã (O2)
        cy.request('POST', '/api/work-orders', { origin: 'cidadao', occurrenceId }).then((os2) => {
          expect(os2.status).to.eq(201);
          expect(os2.body.status).to.eq('Aberta');
          expect(os2.body.origin).to.eq('cidadao');
        });

        // 3. Abertura manual com local e equipamento da região selecionada pela interface (O3, PR #28)
        cy.visit('/#/os');
        cy.get('[data-cy="nova-os"]').click();
        cy.get('[data-cy="origem-os"]').select('manual');
        cy.get('[data-cy="form-os"] select[name="regionId"]').select('1');
        cy.get('[data-cy="form-os"] select[name="equipmentId"] option').should('have.length', 11);
        cy.get('[data-cy="form-os"] select[name="equipmentId"]').select('1');
        cy.get('[data-cy="form-os"] input[name="location"]').type('Praça da Sé, lado norte');
        cy.get('[data-cy="form-os"] textarea[name="description"]').type('Inspeção manual preventiva');
        cy.get('[data-cy="salvar"]').click();
        cy.url().should('match', /#\/os\/\d+$/);
        cy.get('[data-cy="status"]').should('contain', 'Aberta');

        // 4. Tentativa de segunda OS para o mesmo alerta ativo -> recusada (O4, RN19, CA09.3)
        cy.request({
          method: 'POST',
          url: '/api/work-orders',
          body: { origin: 'alerta', alertId },
          failOnStatusCode: false,
        }).its('status').should('eq', 400);

        // 5. Tentativa de abertura manual sem local identificado -> recusada (O5, CA09.2)
        cy.request({
          method: 'POST',
          url: '/api/work-orders',
          body: { origin: 'manual', regionId: 1, location: '   ', description: 'Sem local' },
          failOnStatusCode: false,
        }).then((res) => {
          expect(res.status).to.eq(400);
          expect(res.body.fields).to.have.property('location');
        });
      });
    });
  });

  it('CT10: atribui e reatribui OS a Técnico ativo, bloqueia perfis indevidos e oculta dados pessoais do Técnico', () => {
    cy.request('POST', '/api/occurrences', {
      citizenName: 'Maria Privacidade',
      citizenEmail: 'maria@privado.local',
      citizenPhone: '71988887777',
      type: 'falta de energia',
      description: 'Queda de energia na quadra',
      regionId: 1,
      addressReference: 'Avenida Sete, 50',
    }).then((occRes) => {
      cy.loginAs('gestor');
      cy.request('POST', '/api/work-orders', {
        origin: 'cidadao',
        occurrenceId: occRes.body.id,
      }).then((osRes) => {
        const osId = osRes.body.id;

        // 1. Gestor atribui OS ao Técnico 1 pela interface (CA10.1)
        cy.visit(`/#/os/${osId}`);
        cy.get('[data-cy="dados-cidadao"]')
          .should('be.visible')
          .and('contain', 'Maria Privacidade')
          .and('contain', 'maria@privado.local');

        cy.get('[data-cy="tecnico-select"]').select('2');
        cy.get('[data-cy="atribuir"]').click();
        cy.get('[data-cy="status"]').should('have.text', 'Atribuída');

        // 2. Gestor reatribui ao Técnico 2 (CA10.3)
        cy.get('[data-cy="tecnico-select"]').select('3');
        cy.get('[data-cy="atribuir"]').click();
        cy.contains('Técnico de Teste 2').should('be.visible');

        // 3. Tentativa de atribuir a usuário Gestor (id 1) -> recusada (CA10.2, RN11)
        cy.request({
          method: 'POST',
          url: `/api/work-orders/${osId}/reassign`,
          body: { technicianId: 1 },
          failOnStatusCode: false,
        }).its('status').should('eq', 400);

        // 4. Técnico 2 autenticado: tenta reatribuir (403) e consulta OS sem dados pessoais do cidadão (RNF07, RN15)
        cy.loginAs('tecnico2');
        cy.request({
          method: 'POST',
          url: `/api/work-orders/${osId}/reassign`,
          body: { technicianId: 2 },
          failOnStatusCode: false,
        }).its('status').should('eq', 403);

        cy.request(`/api/work-orders/${osId}`).then((tecOs) => {
          expect(tecOs.status).to.eq(200);
          expect(tecOs.body.occurrence).to.be.undefined;
        });

        cy.reload();
        cy.get('[data-cy="status"]').should('have.text', 'Atribuída');
        cy.get('[data-cy="dados-cidadao"]').should('not.exist');
        cy.contains('Maria Privacidade').should('not.exist');
        cy.contains('maria@privado.local').should('not.exist');
      });
    });
  });

  it('CT11: Técnico inicia e conclui OS com solução resolvendo alerta; outro Técnico é bloqueado e Gestor pode encerrar', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
    cy.request('/api/alerts?status=Ativo').then((alertRes) => {
      const alert1 = alertRes.body.alerts[0].id;
      const alert2 = alertRes.body.alerts[1].id;

      // OS 1 para fluxo completo do Técnico 1
      cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId: alert1 }).then((os1Res) => {
        const os1Id = os1Res.body.id;
        cy.request('POST', `/api/work-orders/${os1Id}/assign`, { technicianId: 2 });

        // OS 2 para testar bloqueio do Técnico 2 e encerramento pelo Gestor (RN12 / D-INS-10)
        cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId: alert2 }).then((os2Res) => {
          const os2Id = os2Res.body.id;
          cy.request('POST', `/api/work-orders/${os2Id}/assign`, { technicianId: 2 });

          // Técnico 1 inicia OS 1 pela UI
          cy.loginAs('tecnico1');
          cy.visit(`/#/os/${os1Id}`);
          cy.get('[data-cy="iniciar"]').click();
          cy.get('[data-cy="status"]').should('have.text', 'Em atendimento');

          // Tenta encerrar sem solução -> recusado (CA11.3)
          cy.request({
            method: 'POST',
            url: `/api/work-orders/${os1Id}/complete`,
            body: { solution: '   ' },
            failOnStatusCode: false,
          }).its('status').should('eq', 400);

          // Encerra OS 1 com solução pela UI (CA11.2, CA11.5)
          cy.get('[data-cy="concluir"]').click();
          cy.get('[data-cy="motivo-input"]').type('Substituição de relé fotoelétrico concluída');
          cy.get('[data-cy="confirmar"]').click();
          cy.get('[data-cy="status"]').should('have.text', 'Concluída');

          // Técnico 1 também inicia OS 2
          cy.request('POST', `/api/work-orders/${os2Id}/start`).its('status').should('eq', 200);

          // Técnico 2 (não atribuído) tenta encerrar OS 2 -> 403 (CA11.4)
          cy.loginAs('tecnico2');
          cy.request({
            method: 'POST',
            url: `/api/work-orders/${os2Id}/complete`,
            body: { solution: 'Tentativa indevida' },
            failOnStatusCode: false,
          }).its('status').should('eq', 403);

          // Gestor encerra OS 2 com solução (RN12 / CT11 passo 6) e confere alertas Resolvidos + auditoria (RNF16)
          cy.loginAs('gestor');
          cy.request('POST', `/api/work-orders/${os2Id}/complete`, {
            solution: 'Encerrada pelo Gestor após validação em campo',
          }).then((res) => {
            expect(res.status).to.eq(200);
            expect(res.body.status).to.eq('Concluída');
          });

          cy.request('/api/alerts?status=Resolvido').then((resolvedRes) => {
            const ids = resolvedRes.body.alerts.map((a) => a.id);
            expect(ids).to.include(alert1).and.include(alert2);
          });

          cy.request('/api/audit-logs?action=work_order.completed').then((auditRes) => {
            expect(auditRes.body.length).to.be.at.least(2);
          });
        });
      });
    });
  });

  it('CT12: cancela OS Aberta e Atribuída com justificativa preservando alerta Ativo e recusa nos estados proibidos', () => {
    cy.loginAs('gestor');
    cy.request('POST', '/api/simulations', { scenario: 'pico' }).its('status').should('eq', 201);
    cy.request('/api/alerts?status=Ativo').then((alertRes) => {
      const alertId = alertRes.body.alerts[0].id;
      const alert2Id = alertRes.body.alerts[1].id;

      cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId }).then((os1Res) => {
        const os1Id = os1Res.body.id;

        // 1. Cancelamento sem justificativa -> recusado (CA18.2)
        cy.request({
          method: 'POST',
          url: `/api/work-orders/${os1Id}/cancel`,
          body: { reason: '' },
          failOnStatusCode: false,
        }).its('status').should('eq', 400);

        // 2. Cancela OS Aberta pela interface: valida erro de campo vazio no diálogo (PR #29), confirma justificativa (CA18.1) e filtra Cancelada (PR #28)
        cy.visit(`/#/os/${os1Id}`);
        cy.get('[data-cy="cancelar-os"]').click();
        cy.get('[data-cy="dialogo"] [data-cy="confirmar"]').click();
        cy.get('[data-cy="erro-reason"]').should('be.visible').and('not.be.empty');
        cy.get('[data-cy="motivo-input"]').type('Abertura em duplicidade');
        cy.get('[data-cy="confirmar"]').click();
        cy.get('[data-cy="status"]').should('have.text', 'Cancelada');

        cy.visit('/#/os');
        cy.get('[data-cy="filtro-status-os"]').select('Cancelada');
        cy.get('[data-cy="tabela-os"] tbody tr').should('have.length', 1).and('contain', 'Cancelada');

        // Alerta vinculado permanece Ativo e permite abrir nova OS (RN25)
        cy.request('/api/alerts?status=Ativo').then((aRes) => {
          expect(aRes.body.alerts.map((a) => a.id)).to.include(alertId);
        });

        cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId }).then((osNova) => {
          expect(osNova.status).to.eq(201);
          const osNovaId = osNova.body.id;

          // 3. Cancela OS Atribuída com justificativa (CA18.1)
          cy.request('POST', `/api/work-orders/${osNovaId}/assign`, { technicianId: 2 });
          cy.request('POST', `/api/work-orders/${osNovaId}/cancel`, {
            reason: 'Equipe redirecionada',
          }).its('body.status').should('eq', 'Cancelada');

          // 4. Tenta cancelar OS já Cancelada -> recusado (CA18.3)
          cy.request({
            method: 'POST',
            url: `/api/work-orders/${osNovaId}/cancel`,
            body: { reason: 'Nova tentativa' },
            failOnStatusCode: false,
          }).its('status').should('eq', 400);
        });

        // 5. Tenta cancelar OS Em atendimento e OS Concluída -> recusado (CA18.3)
        cy.request('POST', '/api/work-orders', { origin: 'alerta', alertId: alert2Id }).then((os2) => {
          const os2Id = os2.body.id;
          cy.request('POST', `/api/work-orders/${os2Id}/assign`, { technicianId: 2 });
          cy.loginAs('tecnico1');
          cy.request('POST', `/api/work-orders/${os2Id}/start`);

          cy.loginAs('gestor');
          cy.request({
            method: 'POST',
            url: `/api/work-orders/${os2Id}/cancel`,
            body: { reason: 'Tentativa em atendimento' },
            failOnStatusCode: false,
          }).its('status').should('eq', 400);

          cy.request('POST', `/api/work-orders/${os2Id}/complete`, { solution: 'Resolvido' });
          cy.request({
            method: 'POST',
            url: `/api/work-orders/${os2Id}/cancel`,
            body: { reason: 'Tentativa concluída' },
            failOnStatusCode: false,
          }).its('status').should('eq', 400);

          // Confirma auditoria de cancelamento (RNF16)
          cy.request('/api/audit-logs?action=work_order.cancelled').then((auditRes) => {
            expect(auditRes.body.length).to.be.at.least(2);
            expect(auditRes.body[0].reason).to.be.a('string').and.not.be.empty;
          });
        });
      });
    });
  });
});
