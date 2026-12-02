/**
 * CT13 — Registro de ocorrência pelo Cidadão e medição de até 3 interações (RF12, RN13, RN22, RN23, RNF08, RNF09)
 * CT14 — Consulta de ocorrência por protocolo e privacidade da resposta (RF13, RN22, RN26, RNF07)
 */

describe('Ocorrências públicas do Cidadão e privacidade (CT13, CT14)', () => {
  beforeEach(() => {
    cy.resetDatabase();
  });

  it('CT13: registra duas ocorrências sem login em 2 interações (<= 3), gera protocolos únicos e recusa descrição vazia', () => {
    let interactions = 0;

    // 1. A partir da tela inicial pública sem login, clicar em "Registrar ocorrência" (interação 1)
    cy.visit('/');
    cy.get('[data-cy="registrar-ocorrencia"]').click().then(() => {
      interactions += 1;
    });

    // Preenchimento do formulário (não contabilizado como interação de navegação conforme CT13 / D-INS-04)
    cy.get('[data-cy="form-ocorrencia"] input[name="citizenName"]').type('Cidadão Teste 1');
    cy.get('[data-cy="form-ocorrencia"] input[name="citizenEmail"]').type('cidadao1@teste.local');
    cy.get('[data-cy="form-ocorrencia"] input[name="citizenPhone"]').type('71999991111');
    cy.get('[data-cy="form-ocorrencia"] select[name="type"]').select('poste apagado');
    cy.get('[data-cy="form-ocorrencia"] select[name="regionId"]').select('1');
    cy.get('[data-cy="form-ocorrencia"] input[name="addressReference"]').type('Praça Municipal, nº 10');
    cy.get('[data-cy="form-ocorrencia"] textarea[name="description"]').type('Poste apagado há dois dias');

    // Enviar formulário (interação 2)
    cy.get('[data-cy="enviar-ocorrencia"]').click().then(() => {
      interactions += 1;
      expect(interactions).to.be.at.most(3);
    });

    cy.get('[data-cy="protocolo"]').invoke('text').then((protocolo1) => {
      expect(protocolo1).to.match(/^PROTOCOLO-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);

      // 2. Segunda ocorrência distinta gera protocolo diferente (CA12.3)
      cy.get('[data-cy="form-ocorrencia"] input[name="citizenName"]').clear().type('Cidadão Teste 2');
      cy.get('[data-cy="form-ocorrencia"] select[name="type"]').select('falta de energia');
      cy.get('[data-cy="form-ocorrencia"] textarea[name="description"]').clear().type('Falta de energia na rua');
      cy.get('[data-cy="enviar-ocorrencia"]').click();

      cy.get('[data-cy="protocolo"]').invoke('text').should((protocolo2) => {
        expect(protocolo2).to.match(/^PROTOCOLO-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);
        expect(protocolo2).to.not.eq(protocolo1);
      });
    });

    // 3. Tentativa omitindo descrição -> recusada indicando campo e motivo (CA12.2, RNF09)
    cy.get('[data-cy="form-ocorrencia"] textarea[name="description"]').clear();
    cy.get('[data-cy="enviar-ocorrencia"]').click();
    cy.get('[data-cy="erro-description"]').should('be.visible').and('not.be.empty');
  });

  it('CT14: consulta protocolo válido exibindo apenas status e tipo (sem dados pessoais) e trata protocolo inexistente', () => {
    cy.request('POST', '/api/occurrences', {
      citizenName: 'João Sigilo LGPD',
      citizenEmail: 'sigilo@lgpd.local',
      citizenPhone: '71977776666',
      type: 'iluminação acesa durante o dia',
      description: 'Luminárias acesas às 14h',
      regionId: 2,
      addressReference: 'Avenida Oceânica, 200',
    }).then((res) => {
      const protocol = res.body.protocol;

      // 1. Verificação na API pública: somente status e type
      cy.request(`/api/occurrences/${protocol}`).then((pubRes) => {
        expect(pubRes.status).to.eq(200);
        expect(Object.keys(pubRes.body).sort()).to.deep.eq(['status', 'type']);
        expect(pubRes.body.status).to.eq('Aberta');
        expect(pubRes.body.type).to.eq('iluminação acesa durante o dia');
      });

      // 2. Verificação na interface pública: sem nome, e-mail, telefone ou CPF
      cy.visit('/#/ocorrencia/consulta');
      cy.get('[data-cy="protocolo-input"]').type(protocol);
      cy.get('[data-cy="consultar"]').click();

      cy.get('[data-cy="resultado-consulta"]')
        .should('be.visible')
        .and('contain', 'iluminação acesa durante o dia')
        .and('contain', 'Aberta')
        .and('not.contain', 'João Sigilo LGPD')
        .and('not.contain', 'sigilo@lgpd.local')
        .and('not.contain', '71977776666');

      // 3. Protocolo inexistente -> mensagem informativa sem vazar dados de terceiros
      cy.get('[data-cy="protocolo-input"]').clear().type('PROTOCOLO-20261120-ZZZZ');
      cy.get('[data-cy="consultar"]').click();
      cy.contains('Nenhuma ocorrência encontrada para este protocolo.').should('be.visible');
      cy.get('[data-cy="resultado-consulta"]').should('not.exist');
    });
  });
});
