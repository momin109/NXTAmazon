import { Model, model, models, Schema } from "mongoose";

export interface IJobLock {
  name: string;
  owner: string;
  lockedUntil: Date;
  lockedAt: Date;
}

const jobLockSchema = new Schema<IJobLock>({
  name: { type: String, required: true, unique: true },
  owner: { type: String, required: true },
  lockedUntil: { type: Date, required: true },
  lockedAt: { type: Date, required: true },
});

const JobLock =
  (models.JobLock as Model<IJobLock>) || model<IJobLock>("JobLock", jobLockSchema);

export default JobLock;
