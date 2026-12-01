// Deep-link de notificação -> tela certa. Retorna null p/ PURAMENTE informativas
// (quem chama deve abrir um popup com o texto maior, em vez de navegar pra lugar nenhum).
//
// Regras (alinhadas ao pedido): resposta de médico -> Perguntas; sobre exame -> Exame/Exames;
// alerta/tendência -> telas correspondentes; link explícito -> segue; senão -> null (popup).
export function notifRoute(n: any): string | null {
  if (!n) return null;
  const d = n.data || {};
  // Dono 30/10: "📞 está te chamando" levava pra /notificacoes — chamada é a rota
  // mais urgente do app, vai DIRETO pra sala (tray tap E popup em foreground).
  if (d.type === 'cross_insight' || d.crossInsight || d.insight_id) return '/notificacoes';
  if ((d.type === 'teleconsulta' || n.type === 'teleconsulta') && d.reminderId) return `/teleconsulta/${d.reminderId}`;
  // Push que sugere alimentação (alerta de valor fora da faixa ou dica): abre a tela de
  // alimentação já no paciente do aviso (pode ser um dependente).
  if (d.screen === 'alimentacao') return `/alimentacao${d.patientId ? `?paciente=${encodeURIComponent(String(d.patientId))}` : ''}`;
  if (d.examId) return `/exams/${d.examId}/show`;
  if (n.type === 'doctor_question' || d.type === 'doctor_question') return '/perguntas';
  if (d.ticketId) return `/suporte/${d.ticketId}`;
  if (d.link) return String(d.link);
  if (n.type === 'alert') return '/alterados';
  if (n.type === 'trend') return '/tendencias';
  // Lembrete de DEPENDENTE: a agenda abre já no paciente do lembrete (sem isso abria no titular, sem o lembrete).
  if (n.type === 'reminder') return d.patientId ? `/lembretes?paciente=${encodeURIComponent(String(d.patientId))}` : '/lembretes';
  if (n.type === 'plan_expiry') return '/planos';
  if (n.type === 'achievement') return '/conquistas';
  if (n.title?.includes('PIX') || n.body?.includes('PIX')) return '/carteira';
  if (n.title?.includes('Indique') || n.body?.includes('Indique')) return '/indique';
  return null;
}
