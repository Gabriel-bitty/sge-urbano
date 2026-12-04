/**
 * CT13 — Registro de ocorrência pelo Cidadão e medição de até 3 interações (RF12, RN13, RN22, RN23, RNF08, RNF09)
 * CT14 — Consulta de ocorrência por protocolo e privacidade da resposta (RF13, RN22, RN26, RNF07)
 */

/**
 * Preenche todos os campos do formulário público. Cada envio preenche o
 * formulário por completo, pois ele é limpo após o registro (PR #25).
 * Campos com valor `undefined` são deixados em branco.
 */
function fillOccurrenceForm(data) {
  const form = (selector) => cy.get(`[data-cy="form-ocorrencia"] ${selector}`);
  const typeIfDefined = (selector, value) => {
    form(selector).clear();
    if (value !== undefined) form(selector).type(value);
  };

  typeIfDefined('input[name="citizenName"]', data.name);
  typeIfDefined('input[name="citizenEmail"]', data.email);
  typeIfDefined('input[name="citizenPhone"]', data.phone);
  form('select[name="type"]').select(data.type);
  form('select[name="regionId"]').select(data.regionId);
  typeIfDefined('input[name="addressReference"]', data.address);
  typeIfDefined('textarea[name="description"]', data.description);
}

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
    fillOccurrenceForm({
      name: 'Cidadão Teste 1',
      email: 'cidadao1@teste.local',
      phone: '71999991111',
      type: 'poste apagado',
      regionId: '1',
      address: 'Praça Municipal, nº 10',
      description: 'Poste apagado há dois dias',
    });

    // Enviar formulário (interação 2)
    cy.get('[data-cy="enviar-ocorrencia"]').click().then(() => {
      interactions += 1;
      expect(interactions).to.be.at.most(3);
    });

    cy.get('[data-cy="protocolo"]').invoke('text').then((protocolo1) => {
      expect(protocolo1).to.match(/^PROTOCOLO-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);

      // 2. Segunda ocorrência distinta gera protocolo diferente (CA12.3)
      fillOccurrenceForm({
        name: 'Cidadão Teste 2',
        email: 'cidadao2@teste.local',
        phone: '71999992222',
        type: 'falta de energia',
        regionId: '1',
        address: 'Rua Chile, nº 20',
        description: 'Falta de energia na rua',
      });
      cy.get('[data-cy="enviar-ocorrencia"]').click();

      cy.get('[data-cy="protocolo"]').invoke('text').should((protocolo2) => {
        expect(protocolo2).to.match(/^PROTOCOLO-\d{8}-[0-9A-HJKMNP-TV-Z]{4}$/);
        expect(protocolo2).to.not.eq(protocolo1);
      });
    });

    // 3. Tentativa omitindo descrição -> recusada indicando campo e motivo (CA12.2, RNF09)
    fillOccurrenceForm({
      name: 'Cidadão Teste 3',
      email: 'cidadao3@teste.local',
      phone: '71999993333',
      type: 'poste apagado',
      regionId: '2',
      address: 'Avenida Oceânica, nº 30',
      description: undefined,
    });
    cy.get('[data-cy="enviar-ocorrencia"]').click();
    cy.get('[data-cy="erro-description"]').should('be.visible').and('not.be.empty');
    cy.get('[data-cy="erro-citizenName"]').should('be.empty');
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
