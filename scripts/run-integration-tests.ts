import { execSync } from 'child_process';
import { runM3SecuritySuite } from '../src/services/__tests__/m3TradingEngineSecurity.test';

async function runIntegrationSuite() {
  console.log('=============== ALGOTRADE AI - AUTOMATED INTEGRATION TEST SUITE ===============\n');

  try {
    console.log('▶ [1/2] Lancement des tests Auto-Apprentissage IA (Closed-Loop Telemetry)...');
    execSync('npx tsx src/services/__tests__/aiClosedLoopLearning.test.ts', { stdio: 'inherit' });

    console.log('\n▶ [2/2] Lancement de la suite Quant Security & MT5 Indicators...');
    const m3Passed = await runM3SecuritySuite();
    if (!m3Passed) {
      console.error('\n❌ DES TESTS DE SÉCURITÉ QUANT / MT5 ONT ÉCHOUÉ.');
      process.exit(1);
    }

    console.log('\n==============================================================================');
    console.log('✅ SUITE DE VALIDATION INTEGRATION RÉUSSIE SANS ERREUR ! ALL SYSTEMS GO ! 🚀');
    console.log('==============================================================================');
  } catch (error: any) {
    console.error('\n❌ ÉCHEC DU TEST RUNNER :', error.message || error);
    process.exit(1);
  }
}

runIntegrationSuite();
