import type { User } from '../../types';

export type UserDraft = User & { password?: string };
export type Inloggegevens = { title: string; email: string; password: string };
