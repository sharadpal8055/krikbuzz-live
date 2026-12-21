import { Schema, model, type Types } from "mongoose";

export interface IChatMessage {
  matchId: string;
  userId: Types.ObjectId;
  userName: string;
  text: string;
  createdAt: Date;
}

const chatMessageSchema = new Schema<IChatMessage>(
  {
    matchId: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true },
    text: { type: String, required: true, trim: true, maxlength: 400 },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false }
);

chatMessageSchema.index({ matchId: 1, createdAt: -1 });

export const ChatMessage = model<IChatMessage>("ChatMessage", chatMessageSchema);