'use client';

import { Suspense, useEffect, useState } from 'react';
import { PageSubnav } from '@/components/PageSubnav';
import { apiFetch } from '@/lib/api';
import { formatCertificateDate, formatCertificateScore } from '@/lib/learning-certificate-view';
import { openLearningPdf } from '@/lib/learning-api';
import rs from '../../catalog/recruitment.module.css';
import shared from '../../../page-shared.module.css';
import ls from '../learning.module.css';

type CertRow = {
  id: string;
  courseTitle: string;
  certificateNumber: string;
  issuedAt: string;
  scorePercent: number | null;
};

function MyCertificatesInner() {
  const [message, setMessage] = useState('');
  const [rows, setRows] = useState<CertRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void apiFetch<{ message?: string; certificates: CertRow[] }>('/api/me/learning/certificates')
      .then((data) => {
        setMessage(data.message ?? '');
        setRows(data.certificates);
      })
      .catch((e) => setMessage(e instanceof Error ? e.message : 'Ошибка загрузки'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className={`${shared.pageShell} ${ls.learnSurface}`}>
      <PageSubnav />
      <div className={ls.learnHead}>
        <div>
          <h1>Мои сертификаты</h1>
          <p>Сертификаты выдаются после завершения назначенного курса.</p>
        </div>
      </div>
      {message ? <p className={shared.formError}>{message}</p> : null}
      {loading ? <p className={ls.hint}>Загрузка…</p> : null}
      {!loading && !message && rows.length === 0 ? <p className={ls.hint}>Нет выданных сертификатов</p> : null}
      <div className={ls.certCardList}>
        {rows.map((row) => (
          <article key={row.id} className={ls.certCard}>
            <div>
              <h2>{row.courseTitle}</h2>
              <p className={ls.hint}>
                № {row.certificateNumber} · {formatCertificateDate(row.issuedAt)} · {formatCertificateScore(row.scorePercent)}
              </p>
            </div>
            <button
              type="button"
              className={rs.btnPrimary}
              onClick={() => void openLearningPdf(`/api/me/learning/certificates/${row.id}/pdf`)}
            >
              PDF
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}

export default function MyCertificatesPage() {
  return (
    <Suspense>
      <MyCertificatesInner />
    </Suspense>
  );
}
