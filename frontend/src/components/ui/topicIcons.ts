import type { ComponentType } from 'react';
import {
  Activity, BarChart2, Bell, BookOpen, Calendar, CheckCircle2, CheckSquare, Clock, Code2, CreditCard, FileText, Gamepad, Globe, Heart, Image, Laptop,
  Lightbulb, Link2, Lock, Mail, MapPin, MessageSquare, Music, Package, PlayCircle, QrCode, Search, Settings, Share2, Shield, ShoppingCart, Sprout, Star,
  Store, Tag, TrendingUp, Trophy, Truck, User, Users, Utensils, Video, Zap,
} from './icons';

type Icon = ComponentType<{ size?: number | string; 'aria-hidden'?: boolean }>;

/** Icons by what a feature is about, the more telling words first. */
const TOPICS = ([
  [/qr\b/, QrCode],
  [/pay|billing|invoic|subscri|refund|pric|wallet|budget|expens|financ|donat/, CreditCard],
  [/review|rating|feedback|testimonial/, Star],
  [/cart|basket|checkout/, ShoppingCart],
  [/deliver|shipping|shipment|courier|order tracking|track\w* (?:an? |the |your )?orders?/, Truck],
  [/score|scoring|leaderboard|achievement|badge|reward|loyalty|rank/, Trophy],
  [/level|progress|growth|goal/, TrendingUp],
  [/order/, Package],
  [/menu|food|meal|recipe|dish|nutrition|ingredient|cooking/, Utensils],
  [/remind|notif|alert|push/, Bell],
  [/calendar|schedul|appointment|booking|reserv|event|availab|shift|agenda/, Calendar],
  [/message|messaging|chat|inbox|comment|conversation|forum|discuss|(?:customer|live|user) support|support (?:cent|desk|request|ticket)|help ?desk/, MessageSquare],
  [/e?mails?\b|newsletter/, Mail],
  [/analytic|report|statistic|insight|metric|dashboard|chart|click|revenue|sales/, BarChart2],
  [/restaurant|shop|store|market|vendor|product/, Store],
  [/customi|setting|preference|config|theme|skin|dark mode/, Settings],
  [/link|url|integrat|webhook/, Link2],
  [/shar|social|referral|invit/, Share2],
  [/coupon|discount|promo|offer|deal|gift|tag/, Tag],
  [/map|location|nearby|gps|route|trail|travel|trip|address/, MapPin],
  [/photo|image|galler|camera|picture/, Image],
  [/video|movie|film|stream/, Video],
  [/music|song|audio|podcast|playlist/, Music],
  [/course|lesson|learn|quiz|book|librar|read|stud/, BookOpen],
  [/obstacle|avoid|moderat|protect|block/, Shield],
  [/game|snake|player|movement/, Gamepad],
  [/plant|garden|water|crop|harvest/, Sprout],
  [/fitness|workout|exercis|health|mood|symptom|sleep/, Activity],
  [/favou?rit|wishlist|like|saved|bookmark/, Heart],
  [/test|run|play|execut|simulat/, PlayCircle],
  [/code|editor|developer|api|script/, Code2],
  [/history|histories|log\b|timeline|archive|version/, Clock],
  [/task|to-?do|project|board|kanban|habit|checklist|track/, CheckSquare],
  [/team|staff|client|customer|patient|student|member|people|users|communit|collabor|friend|follow/, Users],
  [/user|profile|account/, User],
  [/password|secur|sign-?in|log-?in|auth|permission|role|private|verif/, Lock],
  [/domain|website|language|translat|public|publish/, Globe],
  [/real-?time|live|instant|sync|automat/, Zap],
  [/recommend|suggest|idea|smart|\bai\b|personal/, Lightbulb],
  [/search|filter|find|brows|discover|explor|list|catalog|view/, Search],
  [/screen|display|layout/, Laptop],
  [/file|document|upload|note|detail|page|form|content/, FileText],
  [/analytic|report|statistic|insight|metric|trend/, TrendingUp],
] as [RegExp, Icon][]).map(([words, icon]) => ({ words: new RegExp(`\\b(?:${words.source})`, 'i'), icon }));

/** An icon for each of these texts, a different one for each as long as there is another that fits. */
export function topicIcons(texts: string[]): Icon[] {
  const taken = new Set<Icon>();
  return texts.map((text) => {
    const fitting = TOPICS.filter(({ words }) => words.test(text)).map(({ icon }) => icon);
    const icon = fitting.find((one) => !taken.has(one)) ?? fitting[0] ?? CheckCircle2;
    taken.add(icon);
    return icon;
  });
}
