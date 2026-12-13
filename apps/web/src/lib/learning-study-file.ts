export type StudyFileKind =
  | 'image'
  | 'pdf'
  | 'video'
  | 'word'
  | 'sheet'
  | 'slides'
  | 'text'
  | 'file';

function extOf(fileName: string | null | undefined): string {
  const name = (fileName ?? '').trim().toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot) : '';
}

export function studyFileKind(
  fileName: string | null | undefined,
  contentType: string | null | undefined,
): StudyFileKind {
  const ext = extOf(fileName);
  const type = (contentType ?? '').toLowerCase();
  if (type.startsWith('image/') || ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext)) {
    return 'image';
  }
  if (type.startsWith('video/') || ['.mp4', '.webm', '.mov'].includes(ext)) {
    return 'video';
  }
  if (type.includes('pdf') || ext === '.pdf') return 'pdf';
  if (
    type.includes('word') ||
    type.includes('msword') ||
    ext === '.doc' ||
    ext === '.docx'
  ) {
    return 'word';
  }
  if (
    type.includes('sheet') ||
    type.includes('excel') ||
    ext === '.xls' ||
    ext === '.xlsx' ||
    ext === '.csv'
  ) {
    return 'sheet';
  }
  if (
    type.includes('presentation') ||
    type.includes('powerpoint') ||
    ext === '.ppt' ||
    ext === '.pptx'
  ) {
    return 'slides';
  }
  if (type.startsWith('text/') || ext === '.txt' || ext === '.md') return 'text';
  return 'file';
}

export function stripUnsafeHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '');
}

export function slideTextsFromXml(xml: string): string[] {
  const matches = xml.match(/<a:t[^>]*>[\s\S]*?<\/a:t>/g) ?? [];
  return matches
    .map((chunk) =>
      chunk
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim(),
    )
    .filter(Boolean);
}
