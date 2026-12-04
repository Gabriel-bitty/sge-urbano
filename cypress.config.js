const { defineConfig } = require('cypress');
const {
  calculateDeviationPercent,
  classifySeverity,
  detectAnomaly,
} = require('./backend/src/rules/anomalia');

module.exports = defineConfig({
  allowCypressEnv: false,
  e2e: {
    baseUrl: 'http://localhost:3000',
    specPattern: 'cypress/e2e/**/*.cy.js',
    supportFile: 'cypress/support/e2e.js',
    video: false,
    screenshotOnRunFailure: true,
    setupNodeEvents(on) {
      on('task', {
        detectAnomaly({ measured, expected, parameters }) {
          return detectAnomaly(measured, expected, parameters);
        },
        calculateDeviationPercent({ measured, expected }) {
          return calculateDeviationPercent(measured, expected);
        },
        classifySeverity({ anomalyType, deviationPercent, parameters }) {
          return classifySeverity(anomalyType, deviationPercent, parameters);
        },
      });
    },
  },
});
