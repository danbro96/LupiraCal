import { useOnline } from '@danbro96/lupira-expo-query/online';
import { SyncStatusView } from '@danbro96/lupira-expo-paper/components/SyncStatusView';
import type { OpBase } from '@danbro96/lupira-sync-engine/types';
import { AGGREGATE_LABELS } from '../../domain/aggregates';
import { OP_LABELS, opForDisplay, type ClientOp, type OpKind } from '../../domain/ops';
import { engine } from '../../sync/engine';
import { useParkedOps } from '../../state/useParkedOps';
import { useSyncStatus } from '../../state/useSyncStatus';
import { toastError } from '@danbro96/lupira-expo-feedback/toast';

const labelOf = (op: OpBase) => OP_LABELS[op.kind as OpKind] ?? op.kind;
const detailsOf = (op: OpBase) => opForDisplay(op as ClientOp);

/** The review surface for offline writes; discard also rolls the optimistic mirror write back to server truth. */
export function SyncIssuesScreen() {
  const { data: parked = [] } = useParkedOps();
  const status = useSyncStatus();
  const online = useOnline();

  return (
    <SyncStatusView
      status={status}
      parked={parked}
      opLabel={labelOf}
      opDetails={detailsOf}
      online={online}
      progressLabels={AGGREGATE_LABELS}
      onSync={() => {
        engine.sync();
      }}
      onRetry={(commandId) => void engine.retry(commandId).catch(() => toastError('Could not retry the change.'))}
      onDiscard={(commandId) => void engine.discard(commandId).catch(() => toastError('Could not discard the change.'))}
    />
  );
}
