// Comandos reutilizáveis para a suíte E2E/API do SGE-Urbano.

const USERS = {
  gestor: { username: 'gestor.teste', password: 'TesteSGE!2026' },
  tecnico1: { username: 'tecnico1.teste', password: 'TesteSGE!2026' },
  tecnico2: { username: 'tecnico2.teste', password: 'TesteSGE!2026' },
};

Cypress.Commands.add('resetDatabase', () => {
  cy.clearCookies();
  cy.clearLocalStorage();
  return cy.request({
    method: 'POST',
    url: '/api/test/reset',
    body: {},
  }).its('status').should('eq', 200);
});

Cypress.Commands.add('loginAs', (profile) => {
  const credentials = typeof profile === 'string' ? USERS[profile] : profile;
  cy.clearCookies();
  return cy.request({
    method: 'POST',
    url: '/api/auth/login',
    body: credentials,
  }).then((response) => {
    expect(response.status).to.eq(200);
    window.localStorage.setItem('sge.sessaoAtiva', '1');
    return response.body.user;
  });
});

Cypress.Commands.add('logoutApi', () => {
  return cy.request({
    method: 'POST',
    url: '/api/auth/logout',
    failOnStatusCode: false,
  }).then(() => {
    window.localStorage.removeItem('sge.sessaoAtiva');
  });
});

Cypress.Commands.add('loginUi', (username, password) => {
  cy.visit('/#/login');
  cy.get('[data-cy="usuario-input"]').clear().type(username);
  cy.get('[data-cy="senha-input"]').clear().type(password);
  cy.get('[data-cy="entrar"]').click();
});
