export type Role = 'admin' | 'seller' | 'client'

export interface User {
  id: number
  username: string
  full_name: string
  role: Role
  can_write?: boolean
  client?: number | null
}

export interface Paginated<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

export interface Project {
  id: number
  name: string
  address: string
  description: string
  status: 'planning' | 'construction' | 'completed'
  cover: string | null
  latitude: number | null
  longitude: number | null
  blocks_count: number
  apartments_total: number
  apartments_free: number
  apartments_sold: number
}

export interface Block {
  id: number
  project: number
  project_name: string
  name: string
  floors: number
  entrances: number
  completion_date: string | null
  description: string
  cover: string | null
  model_3d: string | null
  model_3d_poster: string | null
  tour_url: string
  default_price_per_m2: number | null
  apartments_total: number
  apartments_free: number
  apartments_reserved: number
  apartments_sold: number
}

export type AptStatus = 'free' | 'reserved' | 'sold'
export type Finish = 'shell' | 'renovated'

export interface TourRef {
  id: number
  name: string
  file: string
}

/** 3D-тур: один HTML-файл на все одинаковые квартиры */
export interface ApartmentTour extends TourRef {
  size: number
  apartments_count: number
  created_at: string
}

export interface Apartment {
  id: number
  block: number
  block_name: string
  project: number
  project_name: string
  number: number
  entrance: number
  floor: number
  rooms: number
  area: number
  price_per_m2: number
  price: number
  finish: Finish
  status: AptStatus
  reserved_until: string | null
  reserved_for: string
  has_balcony: boolean
  layout: string | null
  tour?: TourRef | null
  notes: string
  active_sale: { id: number; contract_number: string; client: string } | null
}

export interface Client {
  id: number
  full_name: string
  phone: string
  phone2: string
  email: string
  passport: string
  address: string
  notes: string
  created_by: User | null
  created_at: string
  sales_count: number
  total_amount: number
  paid_total: number
  debt_total: number
  overdue_total: number
}

export type InstStatus = 'paid' | 'partial' | 'overdue' | 'upcoming'

export interface Installment {
  id: number
  number: number
  due_date: string
  amount: number
  paid_amount: number
  remaining: number
  paid_date: string | null
  status: InstStatus
  reminder?: Reminder | null
}

/** Последнее напоминание клиенту о платеже. */
export interface Reminder {
  sent_at: string
  kind: 'upcoming' | 'due_today' | 'overdue' | 'info'
  push: boolean
  telegram: boolean
  read: boolean
}

export type PayMethod = 'cash' | 'card' | 'transfer'
export type PayKind = 'down_payment' | 'installment' | 'full'

export interface Payment {
  id: number
  sale: number
  contract_number: string
  client_id: number
  client_name: string
  apartment_label: string
  kind: PayKind
  amount: number
  paid_at: string
  method: PayMethod
  receipt_number: string
  comment: string
  created_by: User | null
  is_cancelled: boolean
  cancel_reason: string
  created_at: string
}

export interface DocumentFile {
  id: number
  sale: number
  contract_number: string
  client_name: string
  doc_type: 'contract' | 'passport' | 'receipt' | 'other'
  title: string
  file: string
  size: number
  uploaded_by: User | null
  created_at: string
}

export type SaleStatus = 'active' | 'completed' | 'cancelled'

export interface ApartmentShort {
  id: number
  number: number
  entrance: number
  floor: number
  rooms: number
  area: number
  price: number
  finish: Finish
  block: number
  block_name: string
  project_name: string
  project_address: string
}

export interface SaleList {
  id: number
  contract_number: string
  contract_date: string
  apartment: ApartmentShort
  /** Ещё квартиры в этом же договоре (общая сумма, один график) */
  extra_apartments: ApartmentShort[]
  total_area: number
  price_per_m2: number | null
  /** Обычный ежемесячный платёж */
  monthly_amount: number
  client: { id: number; full_name: string; phone: string; email: string }
  seller: User
  price: number
  discount: number
  payment_type: 'full' | 'installment'
  down_payment: number
  months: number
  first_due_date: string | null
  /** День оплаты каждого месяца; null — ещё не указан (старые договоры) */
  payment_day: number | null
  status: SaleStatus
  total_amount: number
  paid_total: number
  debt_total: number
  overdue_total: number
  oldest_overdue: string | null
  next_due_date: string | null
}

export interface SaleDetail extends SaleList {
  notes: string
  cancel_reason: string
  cancelled_at: string | null
  installments: Installment[]
  payments: Payment[]
  documents: DocumentFile[]
  summary: {
    total: number
    paid: number
    debt: number
    down_payment_paid: number
    overdue_amount: number
    overdue_months: number
    overdue_days: number
    next_due: { due_date: string; amount: number } | null
    progress: number
  }
}

export interface ScheduleRow {
  number?: number
  due_date: string
  amount: number
}

export interface Dashboard {
  period: {
    date_from: string
    date_to: string
    count: number
    amount: number
    installment: number
    full: number
    received: number
  }
  apartments: { total: number; free: number; reserved: number; sold: number; free_value: number }
  portfolio: { contracts: number; total: number; paid: number; debt: number; overdue: number; overdue_clients: number }
  upcoming_30d: { amount: number; count: number }
  monthly: { month: string; received: number; planned: number; sales: number }[]
  by_block: {
    block: number
    block__name: string
    block__project__name: string
    total: number
    free: number
    reserved: number
    sold: number
  }[]
  by_seller: { seller: number; name: string; count: number; amount: number }[]
  by_rooms: { rooms: number; count: number }[]
  top_debtors: {
    sale_id: number
    contract_number: string
    client_id: number
    client: string
    phone: string
    apartment: string
    overdue: number
    overdue_days: number
    debt: number
  }[]
}

// --- кабинет клиента ---
export interface MyInstallment {
  number: number
  due_date: string
  amount: number
  paid_amount: number
  remaining: number
  status: InstStatus
  paid_date: string | null
}

export interface MySale {
  id: number
  contract_number: string
  contract_date: string
  status: SaleStatus
  payment_type: 'full' | 'installment'
  apartments: { project: string; block: string; number: number; entrance: number; floor: number; rooms: number; area: number; completion_date: string | null }[]
  apartments_label: string
  total_area: number
  price_per_m2: number | null
  price: number
  discount: number
  total: number
  down_payment: number
  down_paid: number
  months: number
  payment_day: number | null
  monthly_amount: number
  paid: number
  remaining: number
  paid_percent: number
  remaining_percent: number
  months_closed: number
  overdue_amount: number
  overdue_months: number
  next_due: { date: string; amount: number } | null
  installments: MyInstallment[]
  payments: { paid_at: string; amount: number; kind: string; method: string; receipt_number: string }[]
}

export interface MyCabinet {
  client: { id: number; full_name: string; phone: string }
  today: string
  totals: {
    total: number; paid: number; remaining: number; paid_percent: number; remaining_percent: number
    overdue_amount: number; monthly_amount: number; next_due: { date: string; amount: number } | null
  }
  sales: MySale[]
  unread: number
}

export interface MyNotification {
  id: number
  kind: 'upcoming' | 'due_today' | 'overdue' | 'info'
  title: string
  body: string
  created_at: string
  read: boolean
  sale: number | null
}

export interface MyTelegram {
  enabled: boolean
  connected: boolean
  lang: 'ru' | 'uz' | null
  bot: string | null
  url: string | null
}

export interface AuditEntry {
  id: number
  user: User | null
  action: string
  model: string
  object_id: string
  object_repr: string
  details: Record<string, string>
  created_at: string
}

/** Данные печатного договора: GET /sales/{id}/contract/ */
export interface ContractData {
  id: number
  contract_number: string
  contract_date: string
  status: SaleStatus
  client: { full_name: string; phone: string; passport: string; address: string }
  apartments: { project: string; block: string; entrance: number; floor: number; number: number; rooms: number; area: string }[]
  completion_date: string | null
  payment_type: 'full' | 'installment'
  total: string
  down_payment: string
  months: number
  installments: { number: number; due_date: string; amount: string }[]
  sign: string | null
  stamp: string | null
}
