// Public Local Jobs browsing for the mobile app (no login):
//   job categories ("Popular job categories" / "See all"), job search ("Find jobs"), job details.
// Only PUBLISHED jobs are shown; lists also hide jobs whose application deadline has passed.
const { getPrisma } = require('../../config/prisma');
const {
  JOB_TYPE,
  openJobWhere,
  PUBLIC_INCLUDE,
  toJobCardDto,
  toJobDetailDto,
  JOB_NOT_FOUND,
  pageArgs,
} = require('./jobShared');

/** Active job categories, admin order (sort order, then name), with their open job counts. */
const listCategories = async ({ limit } = {}, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const where = { categoryType: JOB_TYPE, isActive: true };
  const [rows, total] = await Promise.all([
    prisma.category.findMany({
      where,
      select: { id: true, name: true, slug: true, icon: true, description: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      ...(limit ? { take: limit } : {}),
    }),
    prisma.category.count({ where }),
  ]);

  const counts = new Map();
  if (rows.length) {
    const grouped = await prisma.job.groupBy({
      by: ['categoryId'],
      where: { ...openJobWhere(), categoryId: { in: rows.map((r) => r.id) } },
      _count: { _all: true },
    });
    for (const g of grouped) counts.set(Number(g.categoryId), g._count._all);
  }

  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      slug: r.slug,
      icon: r.icon ?? null,
      description: r.description ?? null,
      jobCount: counts.get(Number(r.id)) ?? 0,
    })),
    total,
  };
};

const ORDER_BY = {
  newest: [{ publishedAt: 'desc' }, { id: 'desc' }],
  salary_high: [{ salaryMax: { sort: 'desc', nulls: 'last' } }, { publishedAt: 'desc' }, { id: 'desc' }],
  deadline: [{ applicationDeadline: { sort: 'asc', nulls: 'last' } }, { id: 'desc' }],
};

const emptyPage = (page, pageSize) => ({ items: [], pagination: { page, pageSize, total: 0 } });

/** Builds the Prisma filter for the app job search. Returns null when nothing can match. */
const buildJobWhere = async (prisma, { q, categoryId, category, city, pincode, jobType, workplaceType, minSalary }) => {
  // A job already published stays visible when its category is deactivated (admin rule).
  const and = [openJobWhere()];

  if (categoryId !== undefined) and.push({ categoryId: BigInt(categoryId) });
  if (category) {
    const cat = await prisma.category.findFirst({ where: { categoryType: JOB_TYPE, slug: category, isActive: true }, select: { id: true } });
    if (!cat) return null;
    and.push({ categoryId: cat.id });
  }
  if (city) and.push({ OR: [{ city: { contains: city } }, { locality: { contains: city } }] });
  if (pincode) and.push({ pincode });
  if (jobType) and.push({ jobType });
  if (workplaceType) and.push({ workplaceType });
  if (minSalary !== undefined) {
    and.push({ OR: [{ salaryMax: { gte: minSalary } }, { salaryMax: null, salaryMin: { gte: minSalary } }] });
  }
  if (q) {
    and.push({
      OR: [
        { title: { contains: q } },
        { companyName: { contains: q } },
        { description: { contains: q } },
        { category: { is: { name: { contains: q } } } },
      ],
    });
  }
  return { AND: and };
};

const listJobs = async (query, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const { sort = 'newest', page = 1, pageSize = 20 } = query;
  const where = await buildJobWhere(prisma, query);
  if (!where) return emptyPage(page, pageSize);

  const [rows, total] = await Promise.all([
    prisma.job.findMany({ where, include: PUBLIC_INCLUDE, orderBy: ORDER_BY[sort] || ORDER_BY.newest, ...pageArgs({ page, pageSize }) }),
    prisma.job.count({ where }),
  ]);
  return { items: rows.map(toJobCardDto), pagination: { page, pageSize, total } };
};

/** Job details. Published jobs only (a job past its deadline is shown with acceptingApplications=false). */
const getJob = async (publicId, deps = {}) => {
  const prisma = deps.prisma || getPrisma();
  const row = await prisma.job.findUnique({ where: { publicId }, include: PUBLIC_INCLUDE });
  if (!row || row.status !== 'PUBLISHED') throw JOB_NOT_FOUND();
  return toJobDetailDto(row);
};

module.exports = { listCategories, listJobs, getJob, buildJobWhere };
