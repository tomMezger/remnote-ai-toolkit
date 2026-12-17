import type { Entry } from './input.js';
import type { Group, Step } from './order.js';

export const VERSION = '1.0.0';
export const PORT = 29161;
export type Flashcard = {
  id: string;
  remId: string;
  type: string | {clozeId: string};
  createdAt: number;
  last?: number;
  next?: number;
  wrong?: number;
  historyHash?: string;
  history?: {date: number; score: number; scheduled?: number; isCram?: boolean; responseTime?: number}[];
};
export type Markers = {
  item: boolean;
  extra: boolean;
  list: boolean;
  disabled: boolean;
  autoSort: boolean;
  multipleChoice: boolean;
  typeAnswer: boolean;
  tags: {id: string; name: string; powerup: boolean}[];
};
export type Row = {
  id: string;
  parent: string | null;
  children: string[];
  type: number;
  text: string;
  back?: string;
  partialText?: boolean;
  marks?: Markers;
  cards?: Flashcard[];
  signature?: string;
  document?: boolean;
  direction?: string;
};
export type ReadSpec = {
  id: string;
  scope: 'self' | 'children' | 'tree';
  cards: boolean;
  marks: boolean;
  full: boolean;
};
export type MovePacket = {kind:'move'; step:Step; expected:Group[]};
export type InsertPacket = {kind:'insert'; entry:Entry; expected:Group; index:number; operation:string};
export type Packet = {kind: 'read'; spec: ReadSpec} | {kind: 'ping' | 'reload'} | MovePacket | InsertPacket;
export type Reply = {rows: Row[]} | {version: string; environment: string} | {moved:string} | {created:string} | {reloading:true};
export type Channel = {kb: string; call: (packet: Packet) => Promise<Reply>};
