export const VACANCY_VIEWS = ['grid', 'list'] as const;
export type VacancyView = (typeof VACANCY_VIEWS)[number];

/** Vacancy board stays on cards unless the address asks for the list. */
export function vacancyViewFromParam(raw: string | null | undefined): VacancyView {
  return raw === 'list' ? 'list' : 'grid';
}
