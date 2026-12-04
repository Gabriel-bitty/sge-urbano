/**
 * CT05 e CT06 — Testes de unidade e caixa-branca do módulo de regras de anomalia.
 *
 * Rastreabilidade:
 * - RF06, RF07; RN06, RN07, RN28; RNF01, RNF12, RNF13, RNF18
 * - CA06.1–CA06.8, CA07.1–CA07.2
 * - TD-01, TD-02; caminhos P1–P6 da Seção 4.5 (2ª Entrega)
 */
const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const {
  calculateDeviationPercent,
  classifySeverity,
  detectAnomaly,
  detectarAnomalia,
} = require('../backend/src/rules/anomalia');
const { openDatabase } = require('../backend/src/db/connection');
const { runMigrations } = require('../backend/src/db/migrate');
const { createParametrosRepository } = require('../backend/src/repositories/parametrosRepository');

const DEFAULT_PARAMS = Object.freeze({
  LIM_SUP: 10,
  LIM_INF: 10,
  TOL_ZERO: 0.5,
  FAIXA_BAIXA: 10,
  FAIXA_MEDIA: 20,
  FAIXA_ALTA: 50,
});

describe('CT05 — Detecção de anomalias e severidade por análise de valor-limite (E = 100 kWh)', () => {
  const vectors = [
    // Consumo acima (CA06.1, CA06.2, CA06.6)
    { measured: 109, isAnomaly: false, anomalyType: null, severity: null },
    { measured: 110, isAnomaly: true, anomalyType: 'consumo_acima', severity: 'Baixa' },
    { measured: 119, isAnomaly: true, anomalyType: 'consumo_acima', severity: 'Baixa' },
    { measured: 120, isAnomaly: true, anomalyType: 'consumo_acima', severity: 'Média' },
    { measured: 149, isAnomaly: true, anomalyType: 'consumo_acima', severity: 'Média' },
    { measured: 150, isAnomaly: true, anomalyType: 'consumo_acima', severity: 'Alta' },
    // Consumo abaixo (CA06.3, CA06.7, RN28)
    { measured: 91, isAnomaly: false, anomalyType: null, severity: null },
    { measured: 90, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Baixa' },
    { measured: 81, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Baixa' },
    { measured: 80, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Média' },
    { measured: 51, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Média' },
    { measured: 50, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Alta' },
    // Falha total e fronteira TOL_ZERO (CA06.4, CA06.8, CA07.1)
    { measured: 0.5, isAnomaly: true, anomalyType: 'falha_total', severity: 'Alta' },
    { measured: 0.6, isAnomaly: true, anomalyType: 'consumo_abaixo', severity: 'Alta' },
  ];

  for (const vector of vectors) {
    test(`leitura ${vector.measured} kWh -> ${vector.anomalyType ?? 'sem alerta'} / ${vector.severity ?? 'nenhuma'}`, () => {
      const result = detectAnomaly(vector.measured, 100, DEFAULT_PARAMS);
      assert.equal(result.isAnomaly, vector.isAnomaly);
      assert.equal(result.anomalyType, vector.anomalyType);
      assert.equal(result.severity, vector.severity);
    });
  }

  test('RN28: desvio negativo de 80 kWh sobre E = 100 kWh é -20%', () => {
    assert.equal(calculateDeviationPercent(80, 100), -20);
  });
});

describe('CT06 — Caixa-branca, determinismo (RNF01), isolamento (RNF12/RNF18) e configurabilidade (RNF13)', () => {
  test('exercita todos os caminhos P1–P6 da Seção 4.5 (TD-01 e TD-02)', () => {
    // P1: medido <= TOL_ZERO
    assert.deepEqual(detectAnomaly(0.5, 100, DEFAULT_PARAMS), {
      isAnomaly: true,
      anomalyType: 'falha_total',
      severity: 'Alta',
      deviationPercent: -99.5,
    });
    // P2: desvio >= +LIM_SUP (Baixa)
    assert.deepEqual(detectAnomaly(110, 100, DEFAULT_PARAMS), {
      isAnomaly: true,
      anomalyType: 'consumo_acima',
      severity: 'Baixa',
      deviationPercent: 10,
    });
    // P3: desvio <= -LIM_INF (Baixa)
    assert.deepEqual(detectAnomaly(90, 100, DEFAULT_PARAMS), {
      isAnomaly: true,
      anomalyType: 'consumo_abaixo',
      severity: 'Baixa',
      deviationPercent: -10,
    });
    // P4: dentro da faixa normal
    assert.deepEqual(detectAnomaly(100, 100, DEFAULT_PARAMS), {
      isAnomaly: false,
      anomalyType: null,
      severity: null,
      deviationPercent: 0,
    });
    // P5: |desvio| >= FAIXA_MEDIA e < FAIXA_ALTA
    assert.equal(detectAnomaly(120, 100, DEFAULT_PARAMS).severity, 'Média');
    assert.equal(detectAnomaly(80, 100, DEFAULT_PARAMS).severity, 'Média');
    // P6: |desvio| >= FAIXA_ALTA
    assert.equal(detectAnomaly(150, 100, DEFAULT_PARAMS).severity, 'Alta');
    assert.equal(detectAnomaly(50, 100, DEFAULT_PARAMS).severity, 'Alta');
    // Alias exportado aponta para a mesma função
    assert.equal(detectarAnomalia, detectAnomaly);
  });

  test('RNF01 / CA06.5: 100 execuções idênticas de 110 kWh produzem resultado idêntico', () => {
    const expected = detectAnomaly(110, 100, DEFAULT_PARAMS);
    for (let i = 0; i < 100; i += 1) {
      assert.deepEqual(detectAnomaly(110, 100, DEFAULT_PARAMS), expected);
    }
  });

  test('RNF12 / RNF18: módulo de regras não importa SQLite, Express nem interface', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'backend', 'src', 'rules', 'anomalia.js'),
      'utf8'
    );
    assert.doesNotMatch(source, /\brequire\s*\(/);
    assert.doesNotMatch(source, /node:sqlite|express|document|window/);

    // Verifica separação de camadas: rotas não importam db/connection diretamente
    const routesDir = path.join(__dirname, '..', 'backend', 'src', 'routes');
    for (const file of fs.readdirSync(routesDir).filter((f) => f.endsWith('.js'))) {
      const routeSource = fs.readFileSync(path.join(routesDir, file), 'utf8');
      assert.doesNotMatch(routeSource, /node:sqlite/, `${file} não deve acessar node:sqlite`);
    }
  });

  test('RNF13: alterar LIM_SUP para 15% pela tabela de parâmetros muda o resultado sem alterar código', () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const repo = createParametrosRepository(db);
      repo.update('LIM_SUP', 15);
      const updatedParams = repo.listAsObject();

      assert.equal(updatedParams.LIM_SUP, 15);
      assert.equal(detectAnomaly(114, 100, updatedParams).isAnomaly, false);
      const atLimit = detectAnomaly(115, 100, updatedParams);
      assert.equal(atLimit.isAnomaly, true);
      assert.equal(atLimit.anomalyType, 'consumo_acima');
      assert.equal(atLimit.severity, 'Baixa');
    } finally {
      db.close();
    }
  });

  test('validações defensivas e cobertura total de ramos em anomalia.js', () => {
    // Entradas inválidas em calculateDeviationPercent
    assert.throws(() => calculateDeviationPercent('100', 100), TypeError);
    assert.throws(() => calculateDeviationPercent(NaN, 100), TypeError);
    assert.throws(() => calculateDeviationPercent(-1, 100), RangeError);
    assert.throws(() => calculateDeviationPercent(100, 0), RangeError);
    assert.throws(() => calculateDeviationPercent(100, -10), RangeError);

    // Parâmetros inválidos em assertParameters
    assert.throws(() => detectAnomaly(100, 100, null), TypeError);
    assert.throws(() => detectAnomaly(100, 100, { ...DEFAULT_PARAMS, LIM_SUP: -1 }), RangeError);
    assert.throws(() => detectAnomaly(100, 100, { ...DEFAULT_PARAMS, LIM_SUP: '10' }), TypeError);
    assert.throws(() => detectAnomaly(100, 100, { ...DEFAULT_PARAMS, FAIXA_MEDIA: 5 }), RangeError);
    assert.throws(() => detectAnomaly(100, 100, { ...DEFAULT_PARAMS, FAIXA_ALTA: 15 }), RangeError);

    // classifySeverity direto
    assert.equal(classifySeverity('falha_total', -99.5, DEFAULT_PARAMS), 'Alta');
    assert.equal(classifySeverity('consumo_acima', 25, DEFAULT_PARAMS), 'Média');
    assert.equal(classifySeverity('consumo_acima', 12, DEFAULT_PARAMS), 'Baixa');
  });
});
