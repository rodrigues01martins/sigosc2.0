import { AuthGate } from './components/AuthGate.tsx'
import { AuthProvider } from './components/AuthProvider.tsx'
import { FinancialPartnershipContextProvider } from './components/FinancialPartnershipContextProvider.tsx'
import { OrganizationProvider } from './components/OrganizationProvider.tsx'
import { PartnershipsProvider } from './components/PartnershipsProvider.tsx'
import { PermissionsApiProvider } from './components/PermissionsApiProvider.tsx'
import { RevenuesProvider } from './components/RevenuesProvider.tsx'
import { RevenuePlanConferencesProvider } from './components/RevenuePlanConferencesProvider.tsx'
import { RevenuePlanContextProvider } from './components/RevenuePlanContextProvider.tsx'
import { WorkPlansProvider } from './components/WorkPlansProvider.tsx'
import { environmentValidation } from './config/environment.ts'
import type { AuthContextValue } from './hooks/authContext.ts'
import { getAuthService, getAuthStore } from './services/auth/index.ts'
import { getFinancialPartnershipContextApi } from './services/financialPartnershipContext/index.ts'
import { getOrganizationStore } from './services/organizations/index.ts'
import { getPartnershipDependencies } from './services/partnerships/index.ts'
import { getPermissionsApi } from './services/permissions/index.ts'
import { getRevenuePlanConferencesApi } from './services/revenuePlanConferences/index.ts'
import { getRevenuePlanContextApi } from './services/revenuePlanContext/index.ts'
import { getRevenuesApi } from './services/revenues/index.ts'
import { getWorkPlanDependencies } from './services/workPlans/index.ts'

/** Dependências reais (criadas uma única vez por carregamento). */
const authDependencies: AuthContextValue = { store: getAuthStore(), service: getAuthService() }
const organizationStore = getOrganizationStore()
const permissionsApi = getPermissionsApi()
const partnerships = getPartnershipDependencies()
const workPlans = getWorkPlanDependencies()
const revenuePlanConferences = getRevenuePlanConferencesApi()
const revenuePlanContext = getRevenuePlanContextApi()
const financialPartnershipContext = getFinancialPartnershipContextApi()
const revenues = getRevenuesApi()

function App() {
  return (
    <AuthProvider value={authDependencies}>
      <OrganizationProvider store={organizationStore}>
        <PermissionsApiProvider api={permissionsApi}>
          <PartnershipsProvider value={partnerships}>
            <WorkPlansProvider value={workPlans}>
              <RevenuePlanConferencesProvider api={revenuePlanConferences}>
                <RevenuePlanContextProvider api={revenuePlanContext}>
                  <FinancialPartnershipContextProvider api={financialPartnershipContext}>
                    <RevenuesProvider api={revenues}>
                      <AuthGate environment={environmentValidation.environment} />
                    </RevenuesProvider>
                  </FinancialPartnershipContextProvider>
                </RevenuePlanContextProvider>
              </RevenuePlanConferencesProvider>
            </WorkPlansProvider>
          </PartnershipsProvider>
        </PermissionsApiProvider>
      </OrganizationProvider>
    </AuthProvider>
  )
}

export default App
