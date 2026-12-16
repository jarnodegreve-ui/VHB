import { Fragment } from 'react';
import type { ActivityLogEntry } from '../../types';
import { SkeletonRow } from '../Skeleton';
import { Verwissel } from '../Verwissel';
import { FeedRow } from './FeedRow';

export function LiveActiviteit({
  activityLog,
  activityLogGeladen,
}: {
  activityLog: readonly ActivityLogEntry[];
  activityLogGeladen: boolean;
}) {
  return (
    <Verwissel
      laden={!activityLogGeladen}
      skelet={(
        <div className="space-y-1.5" role="status" aria-busy="true" aria-label="Activiteit wordt geladen">
          <SkeletonRow /><SkeletonRow /><SkeletonRow />
        </div>
      )}
    >
      <div className="space-y-0.5">
        {activityLog.slice(0, 6).map((entry) => (
          <Fragment key={entry.id}><FeedRow entry={entry} /></Fragment>
        ))}
      </div>
    </Verwissel>
  );
}
