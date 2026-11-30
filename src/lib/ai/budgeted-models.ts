import { createOpenAI } from '@ai-sdk/openai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { budgetedFetch } from '@/lib/http/ai-budget-context';
export const openai = createOpenAI({ fetch: budgetedFetch });
export const google = createGoogleGenerativeAI({ fetch: budgetedFetch });

