import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  XCircle,
} from 'lucide-react';
import { formatFriendlyFirebaseError } from '../../lib/firebase';
import { resolveAdminTaskRecord } from '../../services/adminEnterpriseService';
import { AdminRole } from '../../types/loyalty';
import {
  AdminOperationalTask,
  hasAdminCapability,
} from '../../utils/securityGuard';

type PriorityFilter = 'all' | 'high' | 'medium' | 'low';

const PRIORITY_STYLES: Record<
  AdminOperationalTask['priority'],
  { badge: string; label: string }
> = {
  high: { badge: 'bg-[#FFF0E4] text-[#8A2E14] border-[#F8D3BA]', label: 'Prioridad alta' },
  medium: { badge: 'bg-[#FFF5DE] text-[#9E6B18] border-[#F2DFB2]', label: 'Prioridad media' },
  low: { badge: 'bg-[#F5EDE8] text-[#765A51] border-[#E8DCD6]', label: 'Prioridad baja' },
};

export function AdminTasksCenterView({
  tasks,
  adminRole,
  actorUid,
  actorEmail,
  onExecuteTask,
  onTaskResolved,
}: {
  tasks: AdminOperationalTask[];
  adminRole: AdminRole | null;
  actorUid: string;
  actorEmail: string;
  onExecuteTask: (task: AdminOperationalTask) => void;
  onTaskResolved: (taskKey: string) => void;
}) {
  const [filter, setFilter] = useState<PriorityFilter>('all');
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const canResolve = hasAdminCapability(adminRole, 'manage_notes_and_tasks');

  const counts = useMemo(
    () => ({
      all: tasks.length,
      high: tasks.filter((t) => t.priority === 'high').length,
      medium: tasks.filter((t) => t.priority === 'medium').length,
      low: tasks.filter((t) => t.priority === 'low').length,
    }),
    [tasks]
  );

  const visible = useMemo(
    () => (filter === 'all' ? tasks : tasks.filter((t) => t.priority === filter)),
    [tasks, filter]
  );

  const handleResolve = async (
    task: AdminOperationalTask,
    status: 'resolved' | 'dismissed'
  ) => {
    setError('');
    setFeedback('');
    setSaving(true);
    try {
      await resolveAdminTaskRecord({
        taskKey: task.taskKey,
        taskType: task.taskType,
        priority: task.priority,
        status,
        resolutionNote,
        actorUid,
        actorEmail,
      });
      setFeedback(
        `Tarea "${task.title}" marcada como ${status === 'resolved' ? 'resuelta' : 'descartada'} y registrada en auditoría.`
      );
      setResolvingKey(null);
      setResolutionNote('');
      onTaskResolved(task.taskKey);
    } catch (err) {
      setError(formatFriendlyFirebaseError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#3A1B12]">
          Centro de tareas y alertas operativas
        </h1>
        <p className="text-sm text-[#765A51] mt-1">
          Cola automática sin duplicados priorizada por urgencia real: solicitudes de eliminación, reservas próximas a vencer, referidos pendientes, Besties y presupuesto.
        </p>
      </div>

      {/* Priority Filter Bar */}
      <div className="flex flex-wrap gap-2 tabular-nums">
        {(
          [
            { id: 'all', label: `Todas (${counts.all})` },
            { id: 'high', label: `Alta (${counts.high})` },
            { id: 'medium', label: `Media (${counts.medium})` },
            { id: 'low', label: `Baja (${counts.low})` },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
              filter === item.id
                ? 'bg-[#3A1B12] text-white'
                : 'bg-white border border-[#F1E3DC] text-[#765A51] hover:border-[#C8437B]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="p-3.5 rounded-2xl bg-[#FFF0E4] border border-[#F8D3BA] text-xs font-semibold text-[#8A2E14]"
        >
          {error}
        </div>
      )}

      {feedback && (
        <div className="p-3.5 rounded-2xl dulzara-mint-card text-xs font-semibold text-[#1E754B] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Task List */}
      {visible.length === 0 ? (
        <div className="bg-white border border-[#F1E3DC] rounded-[24px] p-10 text-center space-y-2">
          <ClipboardCheck className="w-8 h-8 text-[#1E754B] mx-auto" aria-hidden="true" />
          <p className="font-display text-lg font-semibold text-[#3A1B12]">
            Todo al día en esta vista
          </p>
          <p className="text-xs text-[#765A51]">
            No hay alertas operativas pendientes con esta prioridad.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {visible.map((task) => {
            const p = PRIORITY_STYLES[task.priority];
            const isResolving = resolvingKey === task.taskKey;
            return (
              <div
                key={task.taskKey}
                className="bg-white border border-[#F1E3DC] rounded-[22px] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${p.badge}`}
                      >
                        {p.label}
                      </span>
                      {task.priority === 'high' && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-[#8A2E14]"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <h2 className="font-display text-base font-semibold text-[#3A1B12]">
                      {task.title}
                    </h2>
                    <p className="text-xs text-[#765A51] leading-relaxed">
                      {task.description}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onExecuteTask(task)}
                      className="dulzara-btn-berry px-4 py-2 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {task.actionLabel}
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    {canResolve && !isResolving && (
                      <button
                        type="button"
                        onClick={() => {
                          setResolvingKey(task.taskKey);
                          setResolutionNote('');
                        }}
                        className="dulzara-btn-outline px-3.5 py-2 rounded-full text-xs font-semibold cursor-pointer"
                      >
                        Marcar resuelta
                      </button>
                    )}
                  </div>
                </div>

                {isResolving && (
                  <div className="p-3.5 rounded-2xl bg-[#FFFBF8] border border-[#F1E3DC] space-y-2.5">
                    <input
                      type="text"
                      value={resolutionNote}
                      onChange={(e) => setResolutionNote(e.target.value)}
                      placeholder="Nota breve de resolución para auditoría (ej. Reserva revisada con la clienta)"
                      className="w-full px-3.5 py-2 rounded-xl border border-[#ECDBD2] bg-white text-xs text-[#3A1B12]"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={saving || resolutionNote.trim().length < 3}
                        onClick={() => void handleResolve(task, 'resolved')}
                        className="px-3.5 py-1.5 rounded-full bg-[#1E754B] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Confirmar resolución
                      </button>
                      <button
                        type="button"
                        disabled={saving || resolutionNote.trim().length < 3}
                        onClick={() => void handleResolve(task, 'dismissed')}
                        className="px-3.5 py-1.5 rounded-full bg-[#3A1B12] text-white text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        Descartar alerta
                      </button>
                      <button
                        type="button"
                        onClick={() => setResolvingKey(null)}
                        className="px-3 py-1.5 rounded-full border border-[#ECDBD2] text-xs font-semibold text-[#765A51] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
