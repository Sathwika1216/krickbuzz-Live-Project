import { z } from 'zod';

export const MAX_CHAT_MESSAGE_LENGTH = 300;

export const postChatSchema = z.object({
  text: z
    .string({ required_error: 'Message text is required' })
    .trim()
    .min(1, 'Message cannot be empty')
    .max(MAX_CHAT_MESSAGE_LENGTH, `Message must be at most ${MAX_CHAT_MESSAGE_LENGTH} characters`),
});

export type PostChatInput = z.infer<typeof postChatSchema>;
