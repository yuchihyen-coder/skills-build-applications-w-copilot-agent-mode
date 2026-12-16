import mongoose from 'mongoose';
import { Activity, Team, User, Workout } from '../models/index.js';

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && mongoose.isValidObjectId(value);
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw httpError(400, 'Activity input is required');
  }

  const { userId, teamId, type, minutes } = input as {
    userId?: unknown;
    teamId?: unknown;
    type?: unknown;
    minutes?: unknown;
  };
  if (!isObjectId(userId) || !isObjectId(teamId)) {
    throw httpError(400, 'A valid userId and teamId are required');
  }
  if (typeof type !== 'string' || !type.trim()) {
    throw httpError(400, 'Activity type is required');
  }
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    throw httpError(400, 'Minutes must be a positive number');
  }

  const [user, team] = await Promise.all([
    User.findById(userId).lean(),
    Team.findById(teamId).lean(),
  ]);
  if (!user) throw httpError(404, 'User not found');
  if (!team) throw httpError(404, 'Team not found');

  const activity = await Activity.create({
    user: user._id,
    team: team._id,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
  return activity.toJSON();
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw httpError(400, 'Team input is required');
  }

  const { name, mascot, members } = input as {
    name?: unknown;
    mascot?: unknown;
    members?: unknown;
  };
  if (typeof name !== 'string' || !name.trim()) {
    throw httpError(400, 'Team name is required');
  }
  if (typeof mascot !== 'string' || !mascot.trim()) {
    throw httpError(400, 'Team mascot is required');
  }

  let memberIds: mongoose.Types.ObjectId[] = [];
  if (members !== undefined) {
    if (!Array.isArray(members) || members.some((member) => !isObjectId(member))) {
      throw httpError(400, 'Team members must be valid user IDs');
    }
    memberIds = members.map((member) => new mongoose.Types.ObjectId(member));
  }

  if (memberIds.length > 0) {
    const count = await User.countDocuments({ _id: { $in: memberIds } });
    if (count !== memberIds.length) throw httpError(404, 'One or more team members were not found');
  }

  const team = await Team.create({
    name: name.trim(),
    mascot: mascot.trim(),
    members: memberIds,
  });
  return team.toJSON();
}

export async function getLeaderboard() {
  const teams = await Team.find().lean();
  const teamIds = teams.map((team) => team._id);
  const totals = teamIds.length > 0
    ? await Activity.aggregate<{ _id: mongoose.Types.ObjectId; totalPoints: number }>([
        { $match: { team: { $in: teamIds } } },
        { $group: { _id: '$team', totalPoints: { $sum: '$points' } } },
      ])
    : [];
  const totalByTeam = new Map(
    totals.map((total) => [total._id.toString(), total.totalPoints]),
  );

  return teams
    .map((team) => ({
      teamName: team.name,
      totalPoints: totalByTeam.get(team._id.toString()) ?? 0,
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints || a.teamName.localeCompare(b.teamName))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export async function suggestWorkouts(userEmail: string) {
  const user = await User.findOne({ email: userEmail }).lean();
  if (!user) throw httpError(404, 'User not found');

  const recentActivities = await Activity.find({ user: user._id })
    .sort({ occurredAt: -1 })
    .limit(5)
    .lean();
  const recentFocus = recentActivities[0]?.type;
  const preferredFocus = recentFocus === 'run' || recentFocus === 'cycle'
    ? 'endurance'
    : recentFocus === 'strength'
      ? 'strength'
      : user.fitnessGoal;

  const workouts = await Workout.find().lean();
  const matching = workouts.find((workout) => workout.focus === preferredFocus);
  const fallback = matching ?? workouts[0];
  if (!fallback) return [];

  const reason = recentFocus
    ? `Recommended for your recent ${recentFocus} activity and ${preferredFocus} goal.`
    : `Recommended to support your ${preferredFocus} goal.`;
  return [{ ...fallback, reason }];
}

export { User };
