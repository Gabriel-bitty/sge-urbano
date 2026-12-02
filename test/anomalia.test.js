const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const {
  calculateDeviationPercent,
  classifySeverity,
  detectAnomaly,
} = require('../backend/src/rules/anomalia');

const DEFAULT_PARAMS = {
  LIM_SUP: 25,
  LIM_INF: 25,
  TOL_ZERO: 0.05,
  FAIXA_BAIXA: 25,
  FAIXA_MEDIA: 50,
  FAIXA_ALTA: 100,
};

describe('CT05 - Cálculo de Desvio Percentual e Detecção de Anomalia (RN06 / RN28)', () => {
  test('deve calcular o desvio percentual corretamente', () => {
    assert.equal(calculateDeviationPercent(100, 100), 0);
    assert.equal(calculateDeviationPercent(130, 100), 30);
    assert.equal(calculateDeviationPercent(70, 100), -30);
    assert.equal(calculateDeviationPercent(100, 300), -66.666667);
  });

  test('não deve detectar anomalia quando o consumo está dentro dos limites normais', () => {
    const result = detectAnomaly(124.99, 100, DEFAULT_PARAMS);

    assert.equal(result.isAnomaly, false);
    assert.equal(result.anomalyType, null);
    assert.equal(result.severity, null);
    assert.equal(result.deviationPercent, 24.99);
  });

  test('deve detectar "consumo_acima" quando o desvio atinge ou ultrapassa LIM_SUP', () => {
    const result = detectAnomaly(125, 100, DEFAULT_PARAMS);

    assert.equal(result.isAnomaly, true);
    assert.equal(result.anomalyType, 'consumo_acima');
    assert.equal(result.deviationPercent, 25);
  });

  test('deve detectar "consumo_abaixo" quando o desvio atinge ou ultrapassa -LIM_INF', () => {
    const result = detectAnomaly(75, 100, DEFAULT_PARAMS);

    assert.equal(result.isAnomaly, true);
    assert.equal(result.anomalyType, 'consumo_abaixo');
    assert.equal(result.deviationPercent, -25);
  });

  test('deve detectar "falha_total" quando o consumo medido é menor ou igual a TOL_ZERO', () => {
    const resultZero = detectAnomaly(0, 100, DEFAULT_PARAMS);
    assert.equal(resultZero.isAnomaly, true);
    assert.equal(resultZero.anomalyType, 'falha_total');

    const resultTol = detectAnomaly(0.05, 100, DEFAULT_PARAMS);
    assert.equal(resultTol.isAnomaly, true);
    assert.equal(resultTol.anomalyType, 'falha_total');
  });

  test('deve lançar erro para entradas ou parâmetros inválidos', () => {
    assert.throws(() => calculateDeviationPercent(-1, 100), RangeError);
    assert.throws(() => calculateDeviationPercent(100, 0), RangeError);
    assert.throws(() => detectAnomaly(100, 100, null), TypeError);
    assert.throws(
      () => detectAnomaly(100, 100, { ...DEFAULT_PARAMS, FAIXA_MEDIA: 10 }),
      RangeError
    );
  });
});

describe('CT06 - Classificação de Severidade de Anomalias (RN07)', () => {
  test('deve classificar severidade como "Baixa" para desvios entre LIM_SUP/INF e FAIXA_MEDIA', () => {
    const result = detectAnomaly(130, 100, DEFAULT_PARAMS); // +30%
    assert.equal(result.isAnomaly, true);
    assert.equal(result.severity, 'Baixa');
  });

  test('deve classificar severidade como "Média" para desvios >= FAIXA_MEDIA e < FAIXA_ALTA', () => {
    const result = detectAnomaly(150, 100, DEFAULT_PARAMS); // +50%
    assert.equal(result.isAnomaly, true);
    assert.equal(result.severity, 'Média');

    const resultNeg = detectAnomaly(20, 100, DEFAULT_PARAMS); // -80%
    assert.equal(resultNeg.isAnomaly, true);
    assert.equal(resultNeg.severity, 'Média');
  });

  test('deve classificar severidade como "Alta" para desvios >= FAIXA_ALTA', () => {
    const result = detectAnomaly(200, 100, DEFAULT_PARAMS); // +100%
    assert.equal(result.isAnomaly, true);
    assert.equal(result.severity, 'Alta');
  });

  test('deve classificar severidade como "Alta" sempre que o tipo for "falha_total", independente do desvio', () => {
    // Mesmo que o esperado fosse pequeno (ex: 0.08 kWh, desvio de -37.5%), falha_total exige Alta
    const result = detectAnomaly(0.05, 0.08, DEFAULT_PARAMS);
    assert.equal(result.anomalyType, 'falha_total');
    assert.equal(result.severity, 'Alta');
    assert.equal(classifySeverity('falha_total', -10, DEFAULT_PARAMS), 'Alta');
  });
});