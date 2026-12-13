/** When updating a lesson, dto.moduleId must match the lesson's module if provided. */
export function lessonUpdateModuleError(
  lessonModuleId: string,
  dtoModuleId?: string,
): string | null {
  if (dtoModuleId && dtoModuleId !== lessonModuleId) {
    return 'Модуль не совпадает с уроком';
  }
  return null;
}